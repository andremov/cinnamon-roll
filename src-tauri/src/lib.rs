//! Native side of Cinnamon Roll.
//!
//! Pattern code is arbitrary JavaScript and can call any command here, so no
//! command takes a free-form path on trust. Files are only readable or
//! writable inside the workspace folder, or at a path the user picked in a
//! native dialog during this session. In the workspace only pattern files can
//! be written, since other programs act on the settings and scripts they find
//! in a folder. Recordings are written to the app's own folder under names
//! made on this side, and leave it only through a save dialog. Folder choices
//! are made and persisted on this side, never supplied by the webview.

use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::net::UdpSocket;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, UNIX_EPOCH};

use percent_encoding::percent_decode_str;
use rosc::{encoder, OscBundle, OscMessage, OscPacket, OscTime, OscType};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;

mod agent;
mod closing;
mod control;
mod data_folder;
mod files;
mod recording;
mod sheet_reader;
mod threads;
mod titlebar;

const PATTERN_EXTENSIONS: [&str; 3] = ["strudel", "js", "mjs"];
const AUDIO_EXTENSIONS: [&str; 7] = ["wav", "mp3", "ogg", "flac", "aif", "aiff", "m4a"];
const SKIPPED_DIRS: [&str; 5] = ["node_modules", "target", "dist", "build", "__pycache__"];

#[derive(Default, Serialize, Deserialize, Clone)]
struct Settings {
    workspace: Option<PathBuf>,
    #[serde(default)]
    sample_folders: Vec<PathBuf>,
}

#[derive(Default)]
struct AppState {
    settings: Mutex<Settings>,
    /// Files outside the workspace that the user chose in a dialog
    granted: Mutex<HashSet<PathBuf>>,
}

type CmdResult<T> = Result<T, String>;

fn err<E: std::fmt::Display>(context: &str) -> impl Fn(E) -> String + '_ {
    move |e| format!("{context}: {e}")
}

// ---------------------------------------------------------------- settings

fn settings_path(app: &AppHandle) -> CmdResult<PathBuf> {
    let dir = app.path().app_config_dir().map_err(err("No config directory"))?;
    Ok(dir.join("settings.json"))
}

fn load_settings(app: &AppHandle) -> Settings {
    settings_path(app)
        .ok()
        .and_then(|path| fs::read_to_string(path).ok())
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn save_settings(app: &AppHandle, settings: &Settings) -> CmdResult<()> {
    let path = settings_path(app)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(err("Could not create config directory"))?;
    }
    let text = serde_json::to_string_pretty(settings).map_err(err("Could not encode settings"))?;
    fs::write(path, text).map_err(err("Could not save settings"))
}

// ------------------------------------------------------------- path checks

/// Resolves `.` and `..` without touching the disk, so it works for files
/// that do not exist yet.
fn normalize(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for component in path.components() {
        match component {
            Component::ParentDir => {
                out.pop();
            }
            Component::CurDir => {}
            other => out.push(other),
        }
    }
    out
}

fn is_allowed(state: &AppState, path: &Path) -> bool {
    let path = normalize(path);
    if !path.is_absolute() {
        return false;
    }
    if let Some(workspace) = &state.settings.lock().unwrap().workspace {
        if path.starts_with(normalize(workspace)) {
            return true;
        }
    }
    state.granted.lock().unwrap().contains(&path)
}

fn check_allowed(state: &AppState, path: &str) -> CmdResult<PathBuf> {
    let path = PathBuf::from(path);
    if is_allowed(state, &path) {
        Ok(normalize(&path))
    } else {
        Err(format!("{} is outside the open folder", path.display()))
    }
}

fn has_extension(path: &Path, allowed: &[&str]) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| allowed.contains(&ext.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

/// Like `check_allowed`, for writing: a file the user did not pick in a dialog
/// has to be a pattern
fn check_writable(state: &AppState, path: &str) -> CmdResult<PathBuf> {
    let path = check_allowed(state, path)?;
    if state.granted.lock().unwrap().contains(&path) {
        return Ok(path);
    }
    // On Windows `settings.json:a.js` is a hidden stream of settings.json
    let stream = cfg!(windows) && path.file_name().is_some_and(|name| name.to_string_lossy().contains(':'));
    if stream || !has_extension(&path, &PATTERN_EXTENSIONS) {
        return Err(format!("{} is not a pattern file, so it was not written", path.display()));
    }
    Ok(path)
}

// --------------------------------------------------------------- workspace

#[derive(Serialize)]
struct DirEntry {
    name: String,
    path: String,
    is_dir: bool,
}

#[derive(Serialize)]
struct OpenedFile {
    path: String,
    content: String,
}

#[tauri::command]
fn get_workspace(state: State<'_, AppState>) -> Option<String> {
    let settings = state.settings.lock().unwrap();
    settings
        .workspace
        .as_ref()
        .filter(|path| path.is_dir())
        .map(|path| path.display().to_string())
}

#[tauri::command]
async fn pick_workspace(app: AppHandle, state: State<'_, AppState>) -> CmdResult<Option<String>> {
    let Some(picked) = app.dialog().file().set_title("Open Folder").blocking_pick_folder() else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(err("Unusable folder"))?;
    let snapshot = {
        let mut settings = state.settings.lock().unwrap();
        settings.workspace = Some(path.clone());
        settings.clone()
    };
    save_settings(&app, &snapshot)?;
    Ok(Some(path.display().to_string()))
}

#[tauri::command]
async fn list_dir(path: String, state: State<'_, AppState>) -> CmdResult<Vec<DirEntry>> {
    let dir = check_allowed(&state, &path)?;
    let mut entries: Vec<DirEntry> = fs::read_dir(&dir)
        .map_err(err("Could not read folder"))?
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            let path = entry.path();
            let is_dir = path.is_dir();
            if name.starts_with('.') {
                return None;
            }
            if is_dir && SKIPPED_DIRS.contains(&name.as_str()) {
                return None;
            }
            if !is_dir && !has_extension(&path, &PATTERN_EXTENSIONS) {
                return None;
            }
            Some(DirEntry { name, path: path.display().to_string(), is_dir })
        })
        .collect();
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(entries)
}

#[tauri::command]
async fn read_text(path: String, state: State<'_, AppState>) -> CmdResult<String> {
    let path = check_allowed(&state, &path)?;
    fs::read_to_string(&path).map_err(err("Could not read file"))
}

#[tauri::command]
async fn write_text(path: String, content: String, state: State<'_, AppState>) -> CmdResult<()> {
    let path = check_writable(&state, &path)?;
    fs::write(&path, content).map_err(err("Could not write file"))
}

#[tauri::command]
async fn open_file_dialog(app: AppHandle, state: State<'_, AppState>) -> CmdResult<Option<OpenedFile>> {
    let mut dialog = app
        .dialog()
        .file()
        .set_title("Open Pattern")
        .add_filter("Strudel patterns", &PATTERN_EXTENSIONS)
        .add_filter("All files", &["*"]);
    if let Some(workspace) = state.settings.lock().unwrap().workspace.clone() {
        dialog = dialog.set_directory(workspace);
    }
    let Some(picked) = dialog.blocking_pick_file() else {
        return Ok(None);
    };
    let path = normalize(&picked.into_path().map_err(err("Unusable file"))?);
    let content = fs::read_to_string(&path).map_err(err("Could not read file"))?;
    state.granted.lock().unwrap().insert(path.clone());
    Ok(Some(OpenedFile { path: path.display().to_string(), content }))
}

#[tauri::command]
async fn save_file_dialog(
    app: AppHandle,
    state: State<'_, AppState>,
    content: String,
    suggested_name: String,
) -> CmdResult<Option<String>> {
    // Only the name, so that the dialog opens in the workspace and not in a
    // folder that pattern code chose
    let suggested_name = Path::new(&suggested_name).file_name().unwrap_or_default().to_string_lossy();
    let mut dialog = app
        .dialog()
        .file()
        .set_title("Save Pattern")
        .set_file_name(suggested_name)
        .add_filter("Strudel pattern", &["strudel"])
        .add_filter("JavaScript", &["js"]);
    if let Some(workspace) = state.settings.lock().unwrap().workspace.clone() {
        dialog = dialog.set_directory(workspace);
    }
    let Some(picked) = dialog.blocking_save_file() else {
        return Ok(None);
    };
    let path = normalize(&picked.into_path().map_err(err("Unusable file"))?);
    fs::write(&path, content).map_err(err("Could not write file"))?;
    state.granted.lock().unwrap().insert(path.clone());
    Ok(Some(path.display().to_string()))
}

// ---------------------------------------------------------- sample library

fn samples_root(app: &AppHandle) -> CmdResult<PathBuf> {
    let dir = app.path().app_data_dir().map_err(err("No data directory"))?.join("samples");
    fs::create_dir_all(&dir).map_err(err("Could not create sample library"))?;
    Ok(dir)
}

/// Maps a download URL to its place in the library:
/// `<library>/downloaded/<host>/<path>`. Returns None for anything that
/// cannot be stored safely.
fn cache_path(root: &Path, url: &str) -> Option<PathBuf> {
    let url = tauri::Url::parse(url).ok()?;
    if !matches!(url.scheme(), "http" | "https") || url.query().is_some() {
        return None;
    }
    let mut path = root.join("downloaded").join(sanitize(url.host_str()?)?);
    let mut segments = 0;
    for segment in url.path_segments()? {
        let decoded = percent_decode_str(segment).decode_utf8().ok()?;
        path.push(sanitize(&decoded)?);
        segments += 1;
    }
    (segments > 0).then_some(path)
}

fn sanitize(segment: &str) -> Option<String> {
    let cleaned: String = segment
        .chars()
        .map(|c| if c.is_control() || r#"<>:"/\|?*"#.contains(c) { '_' } else { c })
        .collect();
    let trimmed = cleaned.trim_end_matches(['.', ' ']);
    (!trimmed.is_empty()).then(|| trimmed.to_string())
}

#[derive(Serialize)]
struct LibraryInfo {
    path: String,
    files: u64,
    bytes: u64,
}

fn dir_usage(dir: &Path, files: &mut u64, bytes: &mut u64) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            dir_usage(&path, files, bytes);
        } else if let Ok(meta) = entry.metadata() {
            *files += 1;
            *bytes += meta.len();
        }
    }
}

#[tauri::command]
async fn sample_library_info(app: AppHandle) -> CmdResult<LibraryInfo> {
    let root = samples_root(&app)?;
    let (mut files, mut bytes) = (0, 0);
    dir_usage(&root, &mut files, &mut bytes);
    Ok(LibraryInfo { path: root.display().to_string(), files, bytes })
}

#[tauri::command]
async fn sample_cache_lookup(app: AppHandle, url: String) -> CmdResult<Option<String>> {
    let root = samples_root(&app)?;
    Ok(cache_path(&root, &url)
        .filter(|path| path.is_file())
        .map(|path| path.display().to_string()))
}

/// Stores a downloaded sample. The file bytes are the raw request body and
/// the source URL travels in the `sample-url` header.
#[tauri::command(async)]
fn sample_cache_store(app: AppHandle, request: tauri::ipc::Request<'_>) -> CmdResult<()> {
    let url = request
        .headers()
        .get("sample-url")
        .and_then(|value| value.to_str().ok())
        .ok_or("Missing sample-url header")?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected a binary body".into());
    };
    let root = samples_root(&app)?;
    let path = cache_path(&root, url).ok_or("This URL cannot be stored")?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(err("Could not create folder"))?;
    }
    // Write to a temp name first so an interrupted download never leaves a
    // truncated sample behind.
    let partial = path.with_extension("part");
    fs::write(&partial, bytes).map_err(err("Could not write sample"))?;
    fs::rename(&partial, &path).map_err(err("Could not store sample"))
}

#[tauri::command]
async fn reveal_sample_library(app: AppHandle) -> CmdResult<()> {
    let root = samples_root(&app)?;
    let program = if cfg!(target_os = "windows") {
        "explorer"
    } else if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    std::process::Command::new(program)
        .arg(root)
        .spawn()
        .map(|_| ())
        .map_err(err("Could not open the folder"))
}

/// Opens a link from the assistant's replies in the person's own browser.
/// Only web addresses: the system would also open files and programs.
#[tauri::command]
async fn open_url(url: String) -> CmdResult<()> {
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("Only web addresses can be opened".into());
    }
    let mut command = if cfg!(target_os = "windows") {
        let mut command = std::process::Command::new("rundll32");
        command.arg("url.dll,FileProtocolHandler");
        command
    } else if cfg!(target_os = "macos") {
        std::process::Command::new("open")
    } else {
        std::process::Command::new("xdg-open")
    };
    command.arg(url).spawn().map(|_| ()).map_err(err("Could not open the link"))
}

#[derive(Serialize)]
struct SampleFolder {
    path: String,
    /// Sound name -> absolute file paths, in name order
    sounds: BTreeMap<String, Vec<String>>,
}

/// A sub-folder becomes one sound with its files as variations; a loose audio
/// file becomes a sound named after the file.
fn scan_sample_folder(root: &Path) -> SampleFolder {
    let mut sounds: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for entry in fs::read_dir(root).into_iter().flatten().flatten() {
        let path = entry.path();
        let Some(stem) = path.file_stem().and_then(|s| s.to_str()).map(sound_name) else {
            continue;
        };
        if path.is_dir() {
            let mut files: Vec<String> = fs::read_dir(&path)
                .into_iter()
                .flatten()
                .flatten()
                .map(|e| e.path())
                .filter(|p| p.is_file() && has_extension(p, &AUDIO_EXTENSIONS))
                .map(|p| p.display().to_string())
                .collect();
            files.sort_by_key(|f| f.to_lowercase());
            if !files.is_empty() {
                sounds.entry(stem).or_default().extend(files);
            }
        } else if has_extension(&path, &AUDIO_EXTENSIONS) {
            sounds.entry(stem).or_default().push(path.display().to_string());
        }
    }
    SampleFolder { path: root.display().to_string(), sounds }
}

/// Sound names are used inside mini-notation, so keep them to one plain word
fn sound_name(raw: &str) -> String {
    raw.chars()
        .map(|c| if c.is_alphanumeric() || c == '_' { c.to_ascii_lowercase() } else { '_' })
        .collect()
}

fn allow_asset_dir(app: &AppHandle, dir: &Path) {
    if let Err(e) = app.asset_protocol_scope().allow_directory(dir, true) {
        eprintln!("could not expose {} to the webview: {e}", dir.display());
    }
}

#[tauri::command]
async fn list_sample_folders(state: State<'_, AppState>) -> CmdResult<Vec<SampleFolder>> {
    let folders = state.settings.lock().unwrap().sample_folders.clone();
    Ok(folders.iter().filter(|p| p.is_dir()).map(|p| scan_sample_folder(p)).collect())
}

#[tauri::command]
async fn pick_sample_folder(app: AppHandle, state: State<'_, AppState>) -> CmdResult<Option<SampleFolder>> {
    let Some(picked) = app.dialog().file().set_title("Add Sample Folder").blocking_pick_folder() else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(err("Unusable folder"))?;
    let snapshot = {
        let mut settings = state.settings.lock().unwrap();
        if !settings.sample_folders.contains(&path) {
            settings.sample_folders.push(path.clone());
        }
        settings.clone()
    };
    save_settings(&app, &snapshot)?;
    allow_asset_dir(&app, &path);
    Ok(Some(scan_sample_folder(&path)))
}

#[tauri::command]
async fn remove_sample_folder(app: AppHandle, state: State<'_, AppState>, path: String) -> CmdResult<()> {
    let snapshot = {
        let mut settings = state.settings.lock().unwrap();
        settings.sample_folders.retain(|p| p.display().to_string() != path);
        settings.clone()
    };
    save_settings(&app, &snapshot)
}

// ------------------------------------------------------------------- audio

/// Sends one OSC message over UDP, wrapped in a bundle stamped with the time
/// it should sound so the receiver can schedule it precisely.
#[tauri::command]
async fn send_osc(
    host: String,
    port: u16,
    address: String,
    args: Vec<serde_json::Value>,
    timestamp_ms: f64,
) -> CmdResult<()> {
    let args = args
        .into_iter()
        .map(|value| match value {
            serde_json::Value::String(s) => OscType::String(s),
            serde_json::Value::Bool(b) => OscType::Bool(b),
            serde_json::Value::Number(n) => match n.as_i64().and_then(|i| i32::try_from(i).ok()) {
                Some(i) => OscType::Int(i),
                None => OscType::Float(n.as_f64().unwrap_or(0.0) as f32),
            },
            other => OscType::String(other.to_string()),
        })
        .collect();
    let when = UNIX_EPOCH + Duration::from_secs_f64((timestamp_ms / 1000.0).max(0.0));
    let packet = OscPacket::Bundle(OscBundle {
        timetag: OscTime::try_from(when).map_err(err("Bad timestamp"))?,
        content: vec![OscPacket::Message(OscMessage { addr: address, args })],
    });
    let bytes = encoder::encode(&packet).map_err(err("Could not encode OSC message"))?;
    let socket = UdpSocket::bind("0.0.0.0:0").map_err(err("Could not open a UDP socket"))?;
    socket
        .send_to(&bytes, (host.as_str(), port))
        .map(|_| ())
        .map_err(err("Could not send OSC message"))
}

// --------------------------------------------------------------------- run

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(AppState::default())
        .manage(control::Control::default())
        .manage(agent::Agent::default())
        .manage(closing::Closing::default())
        .manage(recording::Recordings::default())
        .manage(sheet_reader::SheetReader::default())
        .on_window_event(closing::on_window_event)
        .setup(|app| {
            if let Err(e) = data_folder::move_old(app) {
                data_folder::report_and_exit(&e);
            }
            let handle = app.handle().clone();
            let settings = load_settings(&handle);
            // Let the webview load audio from the library and the user's sample folders
            if let Ok(root) = samples_root(&handle) {
                allow_asset_dir(&handle, &root);
            }
            for folder in &settings.sample_folders {
                allow_asset_dir(&handle, folder);
            }
            *app.state::<AppState>().settings.lock().unwrap() = settings;
            // The app still works without the command-line tool
            if let Err(e) = control::start(handle.clone()) {
                eprintln!("{e}");
            }
            // Created here and not from the config alone, because only code can
            // let the page read the clipboard, which Paste in its menus needs
            let window = WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?
                .enable_clipboard_access()
                .build()?;
            // The window starts hidden so it is never seen with the wrong frame
            titlebar::install(&window);
            let _ = window.show();
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_workspace,
            pick_workspace,
            list_dir,
            read_text,
            write_text,
            open_file_dialog,
            save_file_dialog,
            files::read_text_if_exists,
            files::rename_file,
            files::duplicate_file,
            files::delete_file,
            sample_library_info,
            sample_cache_lookup,
            sample_cache_store,
            reveal_sample_library,
            open_url,
            list_sample_folders,
            pick_sample_folder,
            remove_sample_folder,
            recording::recording_start,
            recording::recording_append,
            recording::recording_finish,
            recording::recording_save,
            recording::recording_recover,
            sheet_reader::sheet_reader_status,
            sheet_reader::sheet_reader_install,
            sheet_reader::sheet_reader_remove,
            sheet_reader::sheet_reader_cancel,
            sheet_reader::sheet_reader_read,
            send_osc,
            titlebar::window_controls,
            titlebar::set_title_bar_theme,
            control::control_reply,
            closing::set_unsaved,
            closing::close_prompt_shown,
            closing::close_window,
            closing::discard_and_close,
            agent::agent_send,
            agent::agent_stop,
            agent::agent_threads,
            agent::agent_thread_load,
            agent::agent_thread_save,
            agent::agent_thread_delete,
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                // Do not leave Claude Code or the PDF reader running, or a control file pointing at a dead port
                app.state::<agent::Agent>().kill();
                app.state::<sheet_reader::SheetReader>().cancel();
                if let Ok(file) = control::control_file(app) {
                    let _ = fs::remove_file(file);
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_only_patterns_unless_the_file_was_picked() {
        let root = std::env::temp_dir().join("workspace");
        let picked = std::env::temp_dir().join("elsewhere").join("notes.txt");
        let state = AppState::default();
        state.settings.lock().unwrap().workspace = Some(root.clone());
        state.granted.lock().unwrap().insert(picked.clone());
        let writable = |path: PathBuf| check_writable(&state, path.to_str().unwrap()).is_ok();

        assert!(writable(root.join("song.strudel")));
        assert!(writable(root.join("deep").join("song.JS")));
        assert!(writable(picked.clone()));

        assert!(!writable(root.join(".claude").join("settings.json")));
        assert!(!writable(root.join("run.bat")));
        assert!(!writable(root.join("no-extension")));
        assert!(!writable(root.join("song.js").join("..").join("run.bat")));
        assert!(!writable(picked.with_file_name("other.strudel")));
        if cfg!(windows) {
            assert!(!writable(root.join("settings.json:a.js")));
            assert!(!writable(root.join("settings.json::$DATA")));
        }
    }
}
