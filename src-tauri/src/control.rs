//! Local control server, used by the `strudel` command-line tool.
//!
//! It listens on a random localhost port and requires a token. Both are
//! written to `control.json` in the app's config folder, so only programs
//! running as the same user can find them. Each request is forwarded to the
//! webview, which owns the editor and playback state, and the webview's
//! answer is sent back as the HTTP response.

use std::collections::hash_map::RandomState;
use std::collections::HashMap;
use std::fs;
use std::hash::{BuildHasher, Hasher};
use std::io::Read;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State};

/// How long the webview gets to answer one request
const REPLY_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_BODY_BYTES: u64 = 4 * 1024 * 1024;

#[derive(Default)]
pub struct Control {
    pending: Mutex<HashMap<u64, mpsc::Sender<Value>>>,
    next_id: AtomicU64,
}

pub fn control_file(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| format!("No config directory: {e}"))?;
    Ok(dir.join("control.json"))
}

/// Not cryptographic, but seeded from OS randomness and only ever exposed to
/// processes that can already read this user's files.
fn random_token() -> String {
    (0..4)
        .map(|i| {
            let mut hasher = RandomState::new().build_hasher();
            hasher.write_u64(i);
            format!("{:016x}", hasher.finish())
        })
        .collect()
}

pub fn start(app: AppHandle) -> Result<(), String> {
    let server = tiny_http::Server::http("127.0.0.1:0").map_err(|e| format!("Could not start control server: {e}"))?;
    let port = server.server_addr().to_ip().map(|addr| addr.port()).ok_or("Control server has no port")?;
    let token = random_token();

    let path = control_file(&app)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Could not create config directory: {e}"))?;
    }
    let info = json!({ "port": port, "token": token, "pid": std::process::id() });
    fs::write(&path, info.to_string()).map_err(|e| format!("Could not write {}: {e}", path.display()))?;

    std::thread::spawn(move || {
        for request in server.incoming_requests() {
            let app = app.clone();
            let token = token.clone();
            // One thread per request, so a slow evaluation does not block `strudel stop`
            std::thread::spawn(move || handle(app, &token, request));
        }
    });
    Ok(())
}

fn respond(request: tiny_http::Request, status: u16, body: Value) {
    let header = tiny_http::Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap();
    let response = tiny_http::Response::from_string(body.to_string())
        .with_status_code(status)
        .with_header(header);
    let _ = request.respond(response);
}

fn handle(app: AppHandle, token: &str, mut request: tiny_http::Request) {
    let authorized = request
        .headers()
        .iter()
        .any(|h| h.field.equiv("Authorization") && h.value.as_str() == format!("Bearer {token}"));
    if !authorized {
        return respond(request, 401, json!({ "error": "Wrong or missing token" }));
    }

    let mut body = String::new();
    if request.as_reader().take(MAX_BODY_BYTES).read_to_string(&mut body).is_err() {
        return respond(request, 400, json!({ "error": "Unreadable request body" }));
    }
    let Ok(message) = serde_json::from_str::<Value>(&body) else {
        return respond(request, 400, json!({ "error": "Request body is not JSON" }));
    };
    let Some(command) = message.get("command").and_then(Value::as_str) else {
        return respond(request, 400, json!({ "error": "Missing command" }));
    };

    let control = app.state::<Control>();
    let id = control.next_id.fetch_add(1, Ordering::Relaxed);
    let (sender, receiver) = mpsc::channel();
    control.pending.lock().unwrap().insert(id, sender);

    let payload = json!({ "id": id, "command": command, "args": message.get("args").cloned().unwrap_or(json!({})) });
    if let Err(e) = app.emit("control-request", payload) {
        control.pending.lock().unwrap().remove(&id);
        return respond(request, 500, json!({ "error": format!("Could not reach the window: {e}") }));
    }

    match receiver.recv_timeout(REPLY_TIMEOUT) {
        Ok(result) => {
            let status = if result.get("error").is_some_and(|e| !e.is_null()) { 422 } else { 200 };
            respond(request, status, result)
        }
        Err(_) => {
            control.pending.lock().unwrap().remove(&id);
            respond(request, 504, json!({ "error": "The app did not answer in time" }))
        }
    }
}

/// Called by the webview with the answer to a `control-request` event
#[tauri::command]
pub fn control_reply(control: State<'_, Control>, id: u64, result: Value) {
    if let Some(sender) = control.pending.lock().unwrap().remove(&id) {
        let _ = sender.send(result);
    }
}
