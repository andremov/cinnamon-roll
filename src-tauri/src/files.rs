//! Renaming, duplicating and deleting patterns from the file tree, and telling
//! a file that is gone from one that cannot be read.
//!
//! Pattern code can call these like any other command (see lib.rs), so they
//! are narrower than reading and writing: only pattern files, only inside the
//! open folder, never replacing a file, and deleting means the recycle bin.

use std::fs::{self, File, OpenOptions};
use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};

use tauri::State;

use super::{check_allowed, err, has_extension, normalize, AppState, CmdResult, PATTERN_EXTENSIONS};

/// Names Windows keeps for devices, whatever the extension
const DEVICE_NAMES: [&str; 4] = ["CON", "PRN", "AUX", "NUL"];
const MAX_COPIES: u32 = 1000;

fn is_device_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or_default().trim_end().to_ascii_uppercase();
    let numbered = |prefix: &str| {
        stem.strip_prefix(prefix).is_some_and(|rest| rest.chars().count() == 1 && !rest.starts_with('0'))
    };
    DEVICE_NAMES.contains(&stem.as_str()) || numbered("COM") || numbered("LPT")
}

/// Accepts a plain file name for a pattern: no folders, nothing Windows treats
/// specially, and not a hidden file, which the tree would not show.
fn check_name(name: &str) -> CmdResult<()> {
    if name.trim().is_empty() {
        return Err("The file needs a name".into());
    }
    if name.chars().any(|c| c.is_control() || r#"<>:"/\|?*"#.contains(c)) {
        return Err(format!("{name} cannot be a file name. Leave out < > : \" / \\ | ? *"));
    }
    if name.starts_with('.') {
        return Err("A pattern's name cannot start with a dot".into());
    }
    if is_device_name(name) {
        return Err(format!("{name} is a name Windows keeps for itself"));
    }
    if !has_extension(Path::new(name), &PATTERN_EXTENSIONS) {
        return Err("A pattern's name has to end in .strudel, .js or .mjs".into());
    }
    Ok(())
}

/// A pattern file in the open folder
#[derive(Debug)]
struct PatternFile {
    /// Its folder as the webview knows it
    shown_dir: PathBuf,
    /// Its folder with every link resolved, which is the one that gets used.
    /// Swapping a folder for a link after the check then changes nothing.
    dir: PathBuf,
    name: String,
}

impl PatternFile {
    fn find(workspace: Option<&Path>, path: &str) -> CmdResult<Self> {
        let workspace = workspace.ok_or("No folder is open")?;
        let path = normalize(Path::new(path));
        let outside = || format!("{} is outside the open folder", path.display());
        if !path.is_absolute() || !path.starts_with(normalize(workspace)) {
            return Err(outside());
        }
        let (Some(shown_dir), Some(name)) = (path.parent(), path.file_name().and_then(|name| name.to_str())) else {
            return Err(outside());
        };
        // On Windows `a.txt:b.js` is a hidden stream of a.txt, not a pattern
        if !has_extension(&path, &PATTERN_EXTENSIONS) || (cfg!(windows) && name.contains(':')) {
            return Err(format!("{name} is not a pattern file"));
        }
        let dir = fs::canonicalize(shown_dir).map_err(err("Could not find the folder"))?;
        let root = fs::canonicalize(workspace).map_err(err("Could not find the open folder"))?;
        // A link or junction inside the folder can lead out of it
        if !dir.starts_with(root) {
            return Err(outside());
        }
        let meta = fs::symlink_metadata(dir.join(name)).map_err(err("Could not find the file"))?;
        if !meta.is_file() {
            return Err(format!("{name} is not a pattern file"));
        }
        Ok(Self { shown_dir: shown_dir.to_path_buf(), dir, name: name.to_string() })
    }

    fn path(&self) -> PathBuf {
        self.dir.join(&self.name)
    }

    fn shown(&self, name: &str) -> String {
        self.shown_dir.join(name).display().to_string()
    }

    /// Returns the new path
    fn rename(&self, name: &str) -> CmdResult<String> {
        check_name(name)?;
        move_without_replacing(&self.path(), &self.dir.join(name)).map_err(|e| match e.kind() {
            ErrorKind::AlreadyExists => format!("There is already a file called {name}"),
            _ => format!("Could not rename {}: {e}", self.name),
        })?;
        Ok(self.shown(name))
    }

    /// Copies the file next to itself, as `beat copy.strudel`, and returns the new path
    fn duplicate(&self) -> CmdResult<String> {
        let (stem, extension) = self.name.rsplit_once('.').unwrap_or((&self.name, "strudel"));
        let failed = || err("Could not duplicate the file");
        let mut source = File::open(self.path()).map_err(failed())?;
        for count in 1..=MAX_COPIES {
            let number = if count == 1 { String::new() } else { format!(" {count}") };
            let name = format!("{stem} copy{number}.{extension}");
            let target = self.dir.join(&name);
            // Fails if the file is there, so nothing can slip in between a check and the write
            let mut copy = match OpenOptions::new().write(true).create_new(true).open(&target) {
                Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
                opened => opened.map_err(failed())?,
            };
            if let Err(e) = io::copy(&mut source, &mut copy) {
                // Half a pattern is worse than none
                drop(copy);
                let _ = fs::remove_file(&target);
                return Err(failed()(e));
            }
            return Ok(self.shown(&name));
        }
        Err(format!("There are too many copies of {} already", self.name))
    }

    fn delete(&self) -> CmdResult<()> {
        if !has_recycle_bin(&self.dir) {
            return Err(format!("{} is on a drive without a recycle bin, so it was not deleted", self.name));
        }
        let path = self.path();
        // A thread of its own, as the recycle bin needs COM set up in a way that
        // a shared thread may already have ruled out. The library panics then.
        std::thread::spawn(move || trash::delete(path))
            .join()
            .map_err(|_| "Could not reach the recycle bin".to_string())?
            .map_err(err("Could not move the file to the recycle bin"))
    }
}

/// Windows deletes files for good on drives that have no recycle bin, which
/// are the ones on the network and on USB sticks.
#[cfg(windows)]
fn has_recycle_bin(dir: &Path) -> bool {
    use std::path::{Component, Prefix};
    use windows::core::HSTRING;
    use windows::Win32::Storage::FileSystem::GetDriveTypeW;
    const DRIVE_FIXED: u32 = 3;

    let Some(Component::Prefix(prefix)) = dir.components().next() else { return false };
    let (Prefix::Disk(letter) | Prefix::VerbatimDisk(letter)) = prefix.kind() else { return false };
    let root = HSTRING::from(format!("{}:\\", letter as char));
    unsafe { GetDriveTypeW(&root) == DRIVE_FIXED }
}

#[cfg(not(windows))]
fn has_recycle_bin(_dir: &Path) -> bool {
    true
}

/// Renames a file, or fails with `AlreadyExists` if the new name is taken.
/// `fs::rename` would replace the other file. The system does the checking, so
/// a file that appears at the last moment is safe too, and a change of case
/// alone is not mistaken for a taken name.
#[cfg(windows)]
fn move_without_replacing(from: &Path, to: &Path) -> io::Result<()> {
    use windows::core::HSTRING;
    use windows::Win32::Foundation::WIN32_ERROR;
    use windows::Win32::Storage::FileSystem::{MoveFileExW, MOVE_FILE_FLAGS};

    let moved = unsafe { MoveFileExW(&HSTRING::from(from), &HSTRING::from(to), MOVE_FILE_FLAGS(0)) };
    moved.map_err(|e| match WIN32_ERROR::from_error(&e) {
        Some(code) => io::Error::from_raw_os_error(code.0 as i32),
        None => io::Error::other(e),
    })
}

/// As above. A second link to the file cannot take a name that is in use,
/// which `rename` on these systems would do without a word.
#[cfg(unix)]
fn move_without_replacing(from: &Path, to: &Path) -> io::Result<()> {
    use std::os::unix::fs::MetadataExt;

    let taken = match fs::hard_link(from, to) {
        Ok(()) => return fs::remove_file(from),
        Err(e) => e,
    };
    match fs::symlink_metadata(to) {
        // Some disks have no links. Checking first is the best that is left.
        Err(e) if e.kind() == ErrorKind::NotFound => fs::rename(from, to),
        Err(e) => Err(e),
        Ok(there) => {
            let here = fs::symlink_metadata(from)?;
            // The same file under both names: only the case changes
            if (here.dev(), here.ino()) == (there.dev(), there.ino()) {
                fs::rename(from, to)
            } else if taken.kind() == ErrorKind::AlreadyExists {
                Err(taken)
            } else {
                Err(ErrorKind::AlreadyExists.into())
            }
        }
    }
}

fn read_if_exists(path: &Path) -> CmdResult<Option<String>> {
    match fs::read_to_string(path) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("Could not read file: {e}")),
    }
}

fn find(state: &AppState, path: &str) -> CmdResult<PatternFile> {
    let workspace = state.settings.lock().unwrap().workspace.clone();
    PatternFile::find(workspace.as_deref(), path)
}

/// Like `read_text`, but answers null for a file that does not exist
#[tauri::command]
pub async fn read_text_if_exists(path: String, state: State<'_, AppState>) -> CmdResult<Option<String>> {
    read_if_exists(&check_allowed(&state, &path)?)
}

#[tauri::command]
pub async fn rename_file(path: String, name: String, state: State<'_, AppState>) -> CmdResult<String> {
    find(&state, &path)?.rename(&name)
}

#[tauri::command]
pub async fn duplicate_file(path: String, state: State<'_, AppState>) -> CmdResult<String> {
    find(&state, &path)?.duplicate()
}

#[tauri::command]
pub async fn delete_file(path: String, state: State<'_, AppState>) -> CmdResult<()> {
    find(&state, &path)?.delete()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU32, Ordering};

    /// A workspace folder with a neighbour outside it, removed afterwards
    struct Temp(PathBuf);

    impl Temp {
        fn new() -> Self {
            static NEXT: AtomicU32 = AtomicU32::new(0);
            let id = NEXT.fetch_add(1, Ordering::Relaxed);
            let dir = std::env::temp_dir().join(format!("cinnamon-roll-files-{}-{id}", std::process::id()));
            fs::create_dir_all(dir.join("work/sub")).unwrap();
            fs::create_dir_all(dir.join("outside")).unwrap();
            Self(dir)
        }
        fn work(&self) -> PathBuf {
            self.0.join("work")
        }
        fn write(&self, relative: &str, text: &str) -> String {
            let path = self.0.join(relative);
            fs::write(&path, text).unwrap();
            path.display().to_string()
        }
        fn read(&self, relative: &str) -> String {
            fs::read_to_string(self.0.join(relative)).unwrap()
        }
        fn find(&self, path: &str) -> CmdResult<PatternFile> {
            PatternFile::find(Some(&self.work()), path)
        }
        fn names(&self) -> Vec<String> {
            let mut names: Vec<String> = fs::read_dir(self.work())
                .unwrap()
                .map(|entry| entry.unwrap().file_name().into_string().unwrap())
                .filter(|name| name != "sub")
                .collect();
            names.sort();
            names
        }
    }

    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn accepts_only_plain_pattern_names() {
        for name in ["beat.strudel", "my beat 2.js", "é.mjs", "a.b.JS", "console.js", "com.js"] {
            assert!(check_name(name).is_ok(), "{name}");
        }
        for name in [
            "", "  ", ".js", ".hidden.js", "beat", "beat.txt", "beat.js.", "beat.js ", "../beat.js", "sub/beat.js",
            "sub\\beat.js", "C:beat.js", "beat.txt:x.js", "be\nat.js", "what?.js", "nul.js", "CON.strudel", "com1.js",
        ] {
            assert!(check_name(name).is_err(), "{name:?}");
        }
    }

    #[test]
    fn finds_only_pattern_files_in_the_workspace() {
        let temp = Temp::new();
        let inside = temp.write("work/sub/a.strudel", "a");
        assert!(temp.find(&inside).is_ok());
        assert!(PatternFile::find(None, &inside).is_err());

        assert!(temp.find(&temp.write("outside/a.strudel", "a")).is_err());
        assert!(temp.find(&temp.write("work/notes.txt", "a")).is_err());
        let climbing = temp.work().join("../outside/a.strudel").display().to_string();
        assert!(temp.find(&climbing).is_err());
        assert!(temp.find("a.strudel").is_err());
        assert!(temp.find(&temp.work().join("gone.js").display().to_string()).is_err());
        fs::create_dir(temp.work().join("folder.js")).unwrap();
        assert!(temp.find(&temp.work().join("folder.js").display().to_string()).is_err());
    }

    /// A junction on Windows, which unlike a symlink needs no special rights
    fn link_dir(target: &Path, link: &Path) {
        #[cfg(windows)]
        {
            let made = std::process::Command::new("cmd").args(["/C", "mklink", "/J"]).arg(link).arg(target).output();
            assert!(made.unwrap().status.success());
        }
        #[cfg(unix)]
        std::os::unix::fs::symlink(target, link).unwrap();
    }

    #[test]
    fn does_not_follow_a_link_out_of_the_workspace() {
        let temp = Temp::new();
        temp.write("outside/a.js", "a");
        link_dir(&temp.0.join("outside"), &temp.work().join("link"));
        let through = temp.work().join("link").join("a.js");
        assert!(through.is_file());
        let refused = temp.find(&through.display().to_string()).unwrap_err();
        assert!(refused.contains("outside"), "{refused}");
    }

    #[test]
    fn renames_without_replacing() {
        let temp = Temp::new();
        let a = temp.write("work/a.js", "a");
        temp.write("work/b.js", "b");
        let refused = temp.find(&a).unwrap().rename("b.js").unwrap_err();
        assert_eq!(refused, "There is already a file called b.js");
        assert_eq!((temp.read("work/a.js"), temp.read("work/b.js")), ("a".into(), "b".into()));
        assert!(temp.find(&a).unwrap().rename("../outside/c.js").is_err());
        assert!(temp.find(&a).unwrap().rename("c.exe").is_err());

        let renamed = temp.find(&a).unwrap().rename("c.strudel").unwrap();
        assert_eq!(renamed, temp.work().join("c.strudel").display().to_string());
        assert_eq!(temp.names(), ["b.js", "c.strudel"]);
        assert_eq!(temp.read("work/c.strudel"), "a");
    }

    #[test]
    fn renames_when_only_the_case_changes() {
        let temp = Temp::new();
        let path = temp.write("work/beat.js", "a");
        temp.find(&path).unwrap().rename("Beat.js").unwrap();
        assert_eq!(temp.names(), ["Beat.js"]);
        assert_eq!(temp.read("work/Beat.js"), "a");
    }

    #[test]
    fn duplicates_under_a_free_name() {
        let temp = Temp::new();
        let path = temp.write("work/a.b.js", "a");
        temp.write("work/a.b copy.js", "mine");
        let copy = temp.find(&path).unwrap().duplicate().unwrap();
        assert_eq!(copy, temp.work().join("a.b copy 2.js").display().to_string());
        assert_eq!(temp.read("work/a.b copy 2.js"), "a");
        assert_eq!(temp.read("work/a.b copy.js"), "mine");
    }

    #[test]
    fn tells_a_missing_file_from_an_unreadable_one() {
        let temp = Temp::new();
        temp.write("work/a.js", "a");
        assert_eq!(read_if_exists(&temp.work().join("a.js")), Ok(Some("a".into())));
        assert_eq!(read_if_exists(&temp.work().join("gone.js")), Ok(None));
        assert_eq!(read_if_exists(&temp.work().join("gone/a.js")), Ok(None));
        fs::write(temp.work().join("bad.js"), [0xff, 0xfe, 0x00]).unwrap();
        assert!(read_if_exists(&temp.work().join("bad.js")).is_err());
    }

    /// Leaves a file in the recycle bin, so it only runs when asked for:
    /// `cargo test --lib recycle -- --ignored`
    #[test]
    #[ignore]
    fn deletes_to_the_recycle_bin() {
        let temp = Temp::new();
        let path = temp.write("work/cinnamon-roll-test.js", "a");
        temp.find(&path).unwrap().delete().unwrap();
        assert!(temp.names().is_empty());
    }
}
