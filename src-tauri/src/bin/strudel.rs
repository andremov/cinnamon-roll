//! `strudel`: controls a running Cinnamon Roll window from the command line.
//! Made for scripts and coding agents: plain text out, non-zero exit on failure.

use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::PathBuf;
use std::process::ExitCode;
use std::time::Duration;

use serde_json::{json, Value};

/// The app was first called Strudel Desktop. Its id stays, since it names the
/// folders holding people's settings and samples.
const APP_ID: &str = "com.strudel-desktop.app";

const HELP: &str = "strudel - control a running Cinnamon Roll window

USAGE
  strudel <command> [arguments]

COMMANDS
  status              What is open, whether it is playing, tempo and position
  code                Print the code in the editor
  set-code <file|->   Replace the editor contents with a file, or stdin with -
  play [file|-]       Evaluate the editor code and start playback.
                      With an argument, load that code first.
  stop                Stop playback
  logs [count]        Print recent console lines (default 30)
  open <path>         Load a file into the editor as it is on disk. Refused if
                      the file is open with unsaved edits; save those first.
                      --discard before the path drops them instead. The app's
                      own assistant cannot use it.
  save                Write the editor contents back to the open file. Fails if
                      something else has changed the file since it was opened.
  sounds [filter]     List sound names, optionally only those containing filter
  help                Show this text

OPTIONS
  --json              Print the app's raw JSON answer

EXIT STATUS
  0 on success, 1 if the app reported an error (such as a pattern that failed
  to evaluate), 2 if the app is not running or the command is malformed.

The app must be running. Set STRUDEL_CONTROL_FILE to point at a specific
control.json if it is not in the default location.";

fn control_file() -> Option<PathBuf> {
    if let Some(path) = std::env::var_os("STRUDEL_CONTROL_FILE") {
        return Some(PathBuf::from(path));
    }
    let config_dir = if cfg!(windows) {
        std::env::var_os("APPDATA").map(PathBuf::from)
    } else if cfg!(target_os = "macos") {
        std::env::var_os("HOME").map(|home| PathBuf::from(home).join("Library/Application Support"))
    } else {
        std::env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".config")))
    };
    config_dir.map(|dir| dir.join(APP_ID).join("control.json"))
}

/// Sends one command and returns the HTTP status and parsed body
fn request(command: &str, mut args: Value) -> Result<(u16, Value), String> {
    const NOT_RUNNING: &str = "Cinnamon Roll is not running. Start the app and try again.";

    let file = control_file().ok_or("Could not work out where the app keeps control.json")?;
    let info: Value = std::fs::read_to_string(&file)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .ok_or(NOT_RUNNING)?;
    let port = info["port"].as_u64().ok_or(NOT_RUNNING)?;
    let token = info["token"].as_str().ok_or(NOT_RUNNING)?;

    let mut stream = TcpStream::connect(("127.0.0.1", port as u16)).map_err(|_| NOT_RUNNING)?;
    stream.set_read_timeout(Some(Duration::from_secs(40))).ok();

    // The app sets this for its own assistant, to know which chat is asking
    if let Ok(chat) = std::env::var("STRUDEL_CHAT") {
        args["chat"] = Value::from(chat);
    }
    let body = json!({ "command": command, "args": args }).to_string();
    // HTTP/1.0 keeps the response simple: no chunking, closed when complete
    write!(
        stream,
        "POST /command HTTP/1.0\r\nHost: 127.0.0.1\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
        body.len()
    )
    .map_err(|e| format!("Could not send the command: {e}"))?;

    let mut response = Vec::new();
    stream.read_to_end(&mut response).map_err(|e| format!("No answer from the app: {e}"))?;
    let response = String::from_utf8_lossy(&response);
    let (head, body) = response.split_once("\r\n\r\n").ok_or("Malformed answer from the app")?;
    let status = head
        .split_whitespace()
        .nth(1)
        .and_then(|code| code.parse().ok())
        .ok_or("Malformed answer from the app")?;
    let value = serde_json::from_str(body).map_err(|_| "The app's answer was not JSON")?;
    Ok((status, value))
}

/// Reads code from a file path, or from stdin when the argument is `-`
fn read_source(arg: &str) -> Result<String, String> {
    if arg == "-" {
        let mut text = String::new();
        std::io::stdin().read_to_string(&mut text).map_err(|e| format!("Could not read stdin: {e}"))?;
        Ok(text)
    } else {
        std::fs::read_to_string(arg).map_err(|e| format!("Could not read {arg}: {e}"))
    }
}

fn absolute(path: &str) -> String {
    std::path::absolute(path).map(|p| p.display().to_string()).unwrap_or_else(|_| path.to_string())
}

/// What `open` was asked to do: a path, with `--discard` on either side of it
fn open_args(args: &[String]) -> Option<Value> {
    let (flags, paths): (Vec<&String>, Vec<&String>) = args.iter().partition(|arg| *arg == "--discard");
    match paths[..] {
        // Anything else that looks like an option is a mistake, not a file
        [path] if !path.starts_with("--") => Some(json!({ "path": absolute(path), "discard": !flags.is_empty() })),
        _ => None,
    }
}

/// Turns the app's JSON answer into the text a person or agent reads
fn render(command: &str, value: &Value) -> String {
    let text = |key: &str| value[key].as_str().unwrap_or_default().to_string();
    match command {
        "status" => {
            let file = value["file"].as_str().unwrap_or("Untitled");
            let unsaved = if value["dirty"].as_bool().unwrap_or(false) { " (unsaved changes)" } else { "" };
            format!(
                "file: {file}{unsaved}\nfolder: {}\nplaying: {}\ntempo: {} cycles per minute\ncycle: {}",
                value["workspace"].as_str().unwrap_or("none"),
                if value["playing"].as_bool().unwrap_or(false) { "yes" } else { "no" },
                value["cpm"],
                value["cycle"],
            )
        }
        "code" => text("code"),
        "logs" => lines(&value["lines"]),
        "sounds" => lines(&value["sounds"]),
        "set-code" => "editor updated".into(),
        "play" => "playing".into(),
        "stop" => "stopped".into(),
        "open" => format!("opened {}", text("file")),
        "save" => format!("saved {}", text("file")),
        _ => value.to_string(),
    }
}

fn lines(value: &Value) -> String {
    value
        .as_array()
        .map(|items| items.iter().filter_map(Value::as_str).collect::<Vec<_>>().join("\n"))
        .unwrap_or_default()
}

fn run() -> Result<ExitCode, String> {
    let mut args: Vec<String> = std::env::args().skip(1).collect();
    let raw_json = args.iter().any(|arg| arg == "--json");
    args.retain(|arg| arg != "--json");

    let Some(command) = args.first().map(String::as_str) else {
        println!("{HELP}");
        return Ok(ExitCode::from(2));
    };
    let argument = args.get(1).map(String::as_str);

    let payload = match (command, argument) {
        ("help" | "--help" | "-h", _) => {
            println!("{HELP}");
            return Ok(ExitCode::SUCCESS);
        }
        ("status" | "code" | "stop" | "save", None) => json!({}),
        ("set-code", Some(source)) => json!({ "code": read_source(source)? }),
        ("play", None) => json!({}),
        ("play", Some(source)) => json!({ "code": read_source(source)? }),
        ("logs", count) => {
            let count = match count {
                Some(text) => text.parse::<u64>().map_err(|_| format!("Not a number: {text}"))?,
                None => 30,
            };
            json!({ "count": count })
        }
        ("open", _) => open_args(&args[1..]).ok_or("Usage: strudel open [--discard] <path>")?,
        ("sounds", filter) => json!({ "filter": filter.unwrap_or_default() }),
        _ => return Err(format!("Unknown or incomplete command. Run `strudel help`.")),
    };

    let (status, value) = request(command, payload)?;
    if raw_json {
        println!("{value}");
    } else if status == 200 {
        println!("{}", render(command, &value));
    } else {
        eprintln!("error: {}", value["error"].as_str().unwrap_or("the app reported a failure"));
    }
    Ok(if status == 200 { ExitCode::SUCCESS } else { ExitCode::from(1) })
}

fn main() -> ExitCode {
    run().unwrap_or_else(|message| {
        eprintln!("error: {message}");
        ExitCode::from(2)
    })
}

#[cfg(test)]
mod tests {
    use super::open_args;

    fn args(words: &[&str]) -> Vec<String> {
        words.iter().map(|word| word.to_string()).collect()
    }

    #[test]
    fn opens_without_discarding_unless_told_to() {
        let plain = open_args(&args(&["beat.js"])).unwrap();
        assert_eq!(plain["discard"], false);
        assert!(plain["path"].as_str().unwrap().ends_with("beat.js"));
        for words in [["--discard", "beat.js"], ["beat.js", "--discard"]] {
            let forced = open_args(&args(&words)).unwrap();
            assert_eq!(forced["discard"], true);
            assert_eq!(forced["path"], plain["path"]);
        }
    }

    #[test]
    fn refuses_to_guess_which_file_to_open() {
        for words in [&[][..], &["--discard"], &["a.js", "b.js"], &["--force", "a.js"], &["--force"]] {
            assert!(open_args(&args(words)).is_none(), "{words:?}");
        }
    }
}
