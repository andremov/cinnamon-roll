//! Moves the app's data out of the folders it used under its first name.
//!
//! The app was first called Strudel Desktop, and its id names the folders
//! holding people's settings, chats, samples and recordings, and the webview's
//! storage. This has to run before anything creates the new folders.

use std::fs;
use std::io;
use std::path::Path;
use std::thread::sleep;
use std::time::Duration;

use tauri::{App, Manager};

const ID: &str = "cinnamon-roll";
const OLD_ID: &str = "com.strudel-desktop.app";

/// After an update, the old version's webview can take a moment to let go
const ATTEMPTS: u32 = 20;
const RETRY_DELAY: Duration = Duration::from_millis(250);

pub fn move_old(app: &App) -> Result<(), String> {
    // A test build under another id must not take the real app's data
    if app.config().identifier != ID {
        return Ok(());
    }
    let path = app.path();
    // The webview's folder goes first: it is locked while the old version is
    // running, which stops the rest from being moved out from under it.
    let dirs = [path.app_local_data_dir(), path.app_data_dir(), path.app_config_dir()];
    for dir in dirs.into_iter().flatten() {
        let old = dir.with_file_name(OLD_ID);
        move_folder(&old, &dir, ATTEMPTS)
            .map_err(|e| format!("Could not move {} to {}: {e}", old.display(), dir.display()))?;
    }
    Ok(())
}

/// Does nothing if there is no old folder, or if the new one is already in use
fn move_folder(old: &Path, new: &Path, attempts: u32) -> io::Result<()> {
    if !old.try_exists()? || new.try_exists()? {
        return Ok(());
    }
    let mut attempt = 1;
    loop {
        match fs::rename(old, new) {
            Err(_) if attempt < attempts => sleep(RETRY_DELAY),
            result => return result,
        }
        attempt += 1;
    }
}

/// Starting anyway would create empty new folders, and the old data would
/// never be picked up. So say what is wrong and let the next start try again.
pub fn report_and_exit(error: &str) -> ! {
    eprintln!("{error}");
    #[cfg(windows)]
    {
        use windows::core::{w, HSTRING};
        use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};
        let text = HSTRING::from(format!(
            "Cinnamon Roll could not move its data to its new folder. Nothing was lost.\n\n\
             Close any other Cinnamon Roll window and start it again.\n\n{error}"
        ));
        unsafe { MessageBoxW(None, &text, w!("Cinnamon Roll"), MB_OK | MB_ICONERROR) };
    }
    std::process::exit(1)
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;

    /// An empty folder of this test's own
    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("cinnamon-roll-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn moves_the_old_folder_with_everything_in_it() {
        let root = scratch("move");
        let (old, new) = (root.join(OLD_ID), root.join(ID));
        fs::create_dir_all(old.join("agent")).unwrap();
        fs::write(old.join("agent").join("draft.strudel"), "s(\"bd\")").unwrap();

        move_folder(&old, &new, 1).unwrap();

        assert!(!old.exists());
        assert_eq!(fs::read_to_string(new.join("agent").join("draft.strudel")).unwrap(), "s(\"bd\")");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn leaves_both_alone_when_the_new_folder_exists() {
        let root = scratch("keep");
        let (old, new) = (root.join(OLD_ID), root.join(ID));
        for (dir, text) in [(&old, "old"), (&new, "new")] {
            fs::create_dir_all(dir).unwrap();
            fs::write(dir.join("settings.json"), text).unwrap();
        }

        move_folder(&old, &new, 1).unwrap();

        assert_eq!(fs::read_to_string(old.join("settings.json")).unwrap(), "old");
        assert_eq!(fs::read_to_string(new.join("settings.json")).unwrap(), "new");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn creates_nothing_on_a_first_install() {
        let root = scratch("fresh");
        move_folder(&root.join(OLD_ID), &root.join(ID), 1).unwrap();
        assert!(!root.join(ID).exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn fails_without_losing_anything_while_the_folder_is_in_use() {
        let root = scratch("locked");
        let (old, new) = (root.join(OLD_ID), root.join(ID));
        fs::create_dir_all(&old).unwrap();
        let open = fs::File::create(old.join("lock")).unwrap();

        assert!(move_folder(&old, &new, 2).is_err());
        assert!(old.join("lock").exists() && !new.exists());

        drop(open);
        move_folder(&old, &new, 1).unwrap();
        assert!(new.join("lock").exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn id_matches_the_app_config() {
        let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(config["identifier"], ID);
    }
}
