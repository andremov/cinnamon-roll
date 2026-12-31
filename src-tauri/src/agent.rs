//! The in-window agent: Claude Code running headless as a child process.
//!
//! This uses the `claude` program already installed and signed in on the
//! machine, the same way the Claude Agent SDK does, so no API key is needed.
//! Messages go in and events come out as lines of JSON on stdin and stdout;
//! each output line is forwarded to the webview unchanged.

use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::{control, AppState};

/// Claude Code offers a different shell tool per platform (PowerShell on
/// Windows, Bash elsewhere); naming both gives the agent whichever exists.
const TOOLS: &str = "Read,Edit,Write,Glob,Grep,Bash,PowerShell";

/// The only thing pre-approved is the `strudel` tool. Everything else falls
/// to the permission mode, `acceptEdits`, under which Claude Code lets the
/// agent read and change files in its working folders and refuses the rest:
/// other programs, chained commands, and files elsewhere on disk. File tools
/// are deliberately not listed here, because that would approve them for
/// every path.
const ALLOWED_TOOLS: &str = "Bash(strudel),Bash(strudel *),PowerShell(strudel),PowerShell(strudel *)";

const SYSTEM_PROMPT: &str = r#"You are the assistant inside Strudel Desktop, a desktop editor for Strudel live-coding music patterns (the JavaScript port of TidalCycles). The person is a musician working in this app right now, and you help them write, fix, explain and play patterns.

Your working directory is the folder they have open. Pattern files end in .strudel or .js.

You control the running app with the `strudel` command in your shell tool. It is the only shell command you may run, and it must be run on its own: no pipes, redirects or chained commands.

- `strudel status` shows what is open, whether it is playing, and the tempo.
- `strudel code` prints the code in the editor.
- `strudel set-code <file>` replaces the editor contents with the contents of a file.
- `strudel play` evaluates the editor code and starts playback. It prints the evaluation error if there is one, and exits non-zero. `strudel play <file>` puts a file's contents in the editor first.
- `strudel stop` stops playback.
- `strudel logs` prints recent console lines, including errors from sounds that failed to load.
- `strudel open <path>` loads a file into the editor, discarding unsaved edits.
- `strudel save` writes the editor contents back to the open file.
- `strudel sounds [filter]` lists available sound names.

The editor is what the person sees and hears. To change what is in it, write the complete new code to the draft file named below with the Write tool, then run `strudel play <draft file>` so they see and hear it, and check the result of that command: an evaluation error means the change did not take effect. The draft file is yours; it is not one of their pattern files. Read `strudel code` before editing, because they may have changed it since you last looked. Do not save over a file unless they ask you to keep the change.

Keep replies short. They are reading in a narrow side panel while making music."#;

struct Running {
    child: Child,
    stdin: ChildStdin,
    cwd: PathBuf,
}

#[derive(Default)]
pub struct Agent {
    running: Mutex<Option<Running>>,
    /// Session to resume if the process has to be restarted
    session: Arc<Mutex<Option<String>>>,
}

impl Agent {
    pub fn kill(&self) {
        if let Some(mut running) = self.running.lock().unwrap().take() {
            let _ = running.child.kill();
            let _ = running.child.wait();
        }
    }
}

fn claude_program() -> PathBuf {
    // An app started from the desktop may not have the installer's folder on PATH
    let name = if cfg!(windows) { "claude.exe" } else { "claude" };
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from);
    home.map(|home| home.join(".local").join("bin").join(name))
        .filter(|path| path.is_file())
        .unwrap_or_else(|| PathBuf::from("claude"))
}

/// A folder of the agent's own, for drafts on their way into the editor
fn scratch_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| format!("No data directory: {e}"))?.join("agent");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
    Ok(dir)
}

fn working_dir(app: &AppHandle, state: &AppState) -> Result<PathBuf, String> {
    if let Some(workspace) = state.settings.lock().unwrap().workspace.clone() {
        if workspace.is_dir() {
            return Ok(workspace);
        }
    }
    scratch_dir(app)
}

fn spawn(app: &AppHandle, cwd: PathBuf, session: &Arc<Mutex<Option<String>>>) -> Result<Running, String> {
    let scratch = scratch_dir(app)?;
    let prompt = format!("{SYSTEM_PROMPT}\n\nDraft file: {}", scratch.join("draft.strudel").display());
    let mut command = Command::new(claude_program());
    command
        .current_dir(&cwd)
        .args(["--print", "--verbose", "--include-partial-messages"])
        .args(["--input-format", "stream-json", "--output-format", "stream-json"])
        .args(["--permission-mode", "acceptEdits"])
        .args(["--tools", TOOLS])
        .args(["--allowedTools", ALLOWED_TOOLS])
        // Only settings from the open folder apply, so instructions written
        // for coding work elsewhere on this machine do not leak in.
        .args(["--setting-sources", "project"])
        .arg("--strict-mcp-config")
        .args(["--append-system-prompt", &prompt])
        .arg("--add-dir")
        .arg(&scratch)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(id) = session.lock().unwrap().clone() {
        command.args(["--resume", &id]);
    }

    // Put the `strudel` tool, which sits next to this program, on the agent's PATH
    if let Some(bin_dir) = std::env::current_exe().ok().and_then(|exe| exe.parent().map(PathBuf::from)) {
        let mut paths = vec![bin_dir];
        paths.extend(std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()));
        if let Ok(joined) = std::env::join_paths(paths) {
            command.env("PATH", joined);
        }
    }
    if let Ok(file) = control::control_file(app) {
        command.env("STRUDEL_CONTROL_FILE", file);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }

    let mut child = command
        .spawn()
        .map_err(|e| format!("Could not start Claude Code. Is it installed and signed in? ({e})"))?;
    let stdin = child.stdin.take().ok_or("Claude Code has no stdin")?;
    let stdout = child.stdout.take().ok_or("Claude Code has no stdout")?;
    let stderr = child.stderr.take().ok_or("Claude Code has no stderr")?;

    let events = app.clone();
    let session = session.clone();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if let Ok(event) = serde_json::from_str::<Value>(&line) {
                if let Some(id) = event.get("session_id").and_then(Value::as_str) {
                    *session.lock().unwrap() = Some(id.to_string());
                }
            }
            let _ = events.emit("agent-event", line);
        }
        let _ = events.emit("agent-exit", ());
    });
    let errors = app.clone();
    std::thread::spawn(move || {
        for line in BufReader::new(stderr).lines().map_while(Result::ok) {
            let _ = errors.emit("agent-stderr", line);
        }
    });

    Ok(Running { child, stdin, cwd })
}

/// Sends one message, starting or restarting Claude Code if needed
#[tauri::command]
pub async fn agent_send(
    app: AppHandle,
    state: State<'_, AppState>,
    agent: State<'_, Agent>,
    text: String,
) -> Result<(), String> {
    let cwd = working_dir(&app, &state)?;
    let mut running = agent.running.lock().unwrap();

    let reusable = match running.as_mut() {
        Some(current) => current.cwd == cwd && matches!(current.child.try_wait(), Ok(None)),
        None => false,
    };
    if !reusable {
        if let Some(mut old) = running.take() {
            // A different folder is a different conversation
            if old.cwd != cwd {
                *agent.session.lock().unwrap() = None;
            }
            let _ = old.child.kill();
            let _ = old.child.wait();
        }
        *running = Some(spawn(&app, cwd, &agent.session)?);
    }

    let message = json!({ "type": "user", "message": { "role": "user", "content": text } });
    let current = running.as_mut().expect("agent was just started");
    writeln!(current.stdin, "{message}")
        .and_then(|_| current.stdin.flush())
        .map_err(|e| format!("Could not send the message to Claude Code: {e}"))
}

/// Interrupts the current turn. The conversation resumes on the next message.
#[tauri::command]
pub async fn agent_stop(agent: State<'_, Agent>) -> Result<(), String> {
    agent.kill();
    Ok(())
}

/// Ends the conversation and forgets it
#[tauri::command]
pub async fn agent_reset(agent: State<'_, Agent>) -> Result<(), String> {
    agent.kill();
    *agent.session.lock().unwrap() = None;
    Ok(())
}
