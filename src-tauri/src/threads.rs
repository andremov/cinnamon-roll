//! Saved assistant chats.
//!
//! Chats belong to the folder the assistant was working in, and each folder
//! has a directory of its own under the app's data directory:
//!
//! - `index.json` lists the chats, with the Claude Code session each one
//!   resumes from
//! - `<id>.json` holds what the panel showed for one chat
//!
//! Claude Code keeps its own record of each session, which is what gives the
//! assistant its memory of a chat. These files are what the app needs to list
//! the chats and draw them again.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager};

const MAX_TITLE_CHARS: usize = 80;

/// Held while the files are read or written, since the panel and the thread
/// reading Claude Code's output both change the index
static LOCK: Mutex<()> = Mutex::new(());

#[derive(Serialize, Deserialize, Clone)]
struct Entry {
    id: String,
    title: String,
    /// Milliseconds since 1970, set when the chat was last saved
    updated: u64,
    /// The Claude Code session that continues this chat
    #[serde(default)]
    session: Option<String>,
}

/// What the panel is told about a chat. The session stays on this side.
#[derive(Serialize)]
pub struct ThreadSummary {
    id: String,
    title: String,
    updated: u64,
}

/// The chats of one folder
#[derive(Clone)]
pub struct Store {
    dir: PathBuf,
}

/// Ids come from the webview and become file names, so they are kept plain
fn check_id(id: &str) -> Result<(), String> {
    let plain = !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    if plain {
        Ok(())
    } else {
        Err("Bad chat id".into())
    }
}

/// A directory name for a folder: its own name, to be readable, and a hash of
/// its full path, to tell apart folders that share a name.
fn folder_key(folder: &Path) -> String {
    let mut path = folder.to_string_lossy().replace('\\', "/");
    if cfg!(windows) {
        path = path.to_lowercase();
    }
    let path = path.trim_end_matches('/');
    // FNV-1a, written out because the standard hasher may change between Rust versions
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in path.bytes() {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    let name: String = path
        .rsplit('/')
        .next()
        .unwrap_or("")
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(32)
        .collect();
    format!("{name}-{hash:016x}")
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Writes through a temporary file so a crash never leaves half a file
fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    let text = serde_json::to_string(value).map_err(|e| format!("Could not encode the chat: {e}"))?;
    let partial = path.with_extension("part");
    fs::write(&partial, text)
        .and_then(|_| fs::rename(&partial, path))
        .map_err(|e| format!("Could not save the chat: {e}"))
}

impl Store {
    pub fn for_folder(app: &AppHandle, folder: &Path) -> Result<Store, String> {
        let data = app.path().app_data_dir().map_err(|e| format!("No data directory: {e}"))?;
        let dir = data.join("agent").join("threads").join(folder_key(folder));
        fs::create_dir_all(&dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
        Ok(Store { dir })
    }

    fn read_index(&self) -> Vec<Entry> {
        fs::read_to_string(self.dir.join("index.json"))
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default()
    }

    fn write_index(&self, entries: &[Entry]) -> Result<(), String> {
        write_json(&self.dir.join("index.json"), &entries)
    }

    /// The saved chats, most recent first
    pub fn list(&self) -> Vec<ThreadSummary> {
        let _guard = LOCK.lock().unwrap();
        let mut entries = self.read_index();
        entries.sort_by(|a, b| b.updated.cmp(&a.updated));
        entries
            .into_iter()
            // A chat is listed once the panel has saved it, which gives it a title
            .filter(|entry| !entry.title.is_empty())
            .map(|entry| ThreadSummary { id: entry.id, title: entry.title, updated: entry.updated })
            .collect()
    }

    /// What the panel showed for a chat, as the panel saved it
    pub fn load(&self, id: &str) -> Result<Option<Value>, String> {
        check_id(id)?;
        let _guard = LOCK.lock().unwrap();
        Ok(fs::read_to_string(self.dir.join(format!("{id}.json")))
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok()))
    }

    pub fn save(&self, id: &str, title: &str, items: &Value) -> Result<(), String> {
        check_id(id)?;
        let title: String = title.chars().take(MAX_TITLE_CHARS).collect();
        let _guard = LOCK.lock().unwrap();
        write_json(&self.dir.join(format!("{id}.json")), items)?;
        let mut entries = self.read_index();
        match entries.iter_mut().find(|entry| entry.id == id) {
            Some(entry) => {
                entry.title = title;
                entry.updated = now_ms();
            }
            None => entries.push(Entry { id: id.to_string(), title, updated: now_ms(), session: None }),
        }
        self.write_index(&entries)
    }

    pub fn delete(&self, id: &str) -> Result<(), String> {
        check_id(id)?;
        let _guard = LOCK.lock().unwrap();
        let mut entries = self.read_index();
        entries.retain(|entry| entry.id != id);
        self.write_index(&entries)?;
        match fs::remove_file(self.dir.join(format!("{id}.json"))) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(format!("Could not delete the chat: {e}")),
            _ => Ok(()),
        }
    }

    pub fn session(&self, id: &str) -> Option<String> {
        let _guard = LOCK.lock().unwrap();
        self.read_index().into_iter().find(|entry| entry.id == id).and_then(|entry| entry.session)
    }

    /// Records the session a chat continues from, or forgets it
    pub fn set_session(&self, id: &str, session: Option<&str>) -> Result<(), String> {
        check_id(id)?;
        let _guard = LOCK.lock().unwrap();
        let mut entries = self.read_index();
        let session = session.map(str::to_string);
        match entries.iter_mut().find(|entry| entry.id == id) {
            Some(entry) => entry.session = session,
            // The session can arrive before the panel first saves the chat
            None => entries.push(Entry { id: id.to_string(), title: String::new(), updated: now_ms(), session }),
        }
        self.write_index(&entries)
    }
}
