//! Reads printed sheet music from PDFs and pictures with Audiveris, a separate
//! program that is downloaded the first time it is needed.
//!
//! Pattern code can call these commands like any other (see lib.rs), so none
//! of them takes a path or an address. The download is one fixed version with
//! a known checksum, and it is unpacked without being installed: everything
//! stays in the app's `sheet-reader` folder. What to read comes in as bytes,
//! and the scores go back the same way.

use std::fs::{self, File};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager, State};

use super::{dir_usage, err, CmdResult};

// To move to a newer version, change these three together
const VERSION: &str = "5.11.0";
const URL: &str = "https://github.com/Audiveris/audiveris/releases/download/5.11.0/Audiveris-5.11.0-windowsConsole-x86_64.msi";
const SHA256: &str = "5f1b4e96a12c53c7da426814b76e599363c4181e291855996e0a6878dda95f71";

const SUPPORTED: bool = cfg!(all(windows, target_arch = "x86_64"));
const FILE_TYPES: [&str; 6] = ["pdf", "png", "jpg", "jpeg", "tif", "tiff"];
const CANCELLED: &str = "cancelled";

#[derive(Default)]
pub struct SheetReader {
    busy: AtomicBool,
    cancelled: AtomicBool,
    child: Mutex<Option<Child>>,
}

impl SheetReader {
    /// Stops whatever it is doing
    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        if let Some(child) = self.child.lock().unwrap().as_mut() {
            let _ = child.kill();
        }
    }

    fn check_cancelled(&self) -> CmdResult<()> {
        if self.cancelled.load(Ordering::SeqCst) { Err(CANCELLED.into()) } else { Ok(()) }
    }

    /// Claims the reader until the result is dropped
    fn begin(&self) -> CmdResult<Busy<'_>> {
        if self.busy.swap(true, Ordering::SeqCst) {
            return Err("The PDF reader is busy. Try again when it is done.".into());
        }
        self.cancelled.store(false, Ordering::SeqCst);
        Ok(Busy(self))
    }
}

struct Busy<'a>(&'a SheetReader);

impl Drop for Busy<'_> {
    fn drop(&mut self) {
        self.0.busy.store(false, Ordering::SeqCst);
    }
}

/// A folder that is deleted when this is dropped
struct TempFolder(PathBuf);

impl Drop for TempFolder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[derive(Serialize, Clone, Debug, PartialEq)]
struct Progress {
    stage: &'static str,
    done: u64,
    /// 0 if it is not known
    total: u64,
}

fn report(app: &AppHandle, stage: &'static str, done: u64, total: u64) {
    let _ = app.emit("sheet-reader-progress", Progress { stage, done, total });
}

fn root(app: &AppHandle) -> CmdResult<PathBuf> {
    Ok(app.path().app_data_dir().map_err(err("No data directory"))?.join("sheet-reader"))
}

fn program(root: &Path) -> PathBuf {
    root.join(VERSION).join("Audiveris.exe")
}

fn remove_folder(path: &Path) -> CmdResult<()> {
    match fs::remove_dir_all(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(format!("Could not remove the PDF reader: {e}")),
        _ => Ok(()),
    }
}

/// Keeps console windows away, and leaves the processor to the music that is playing
fn in_background(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW and BELOW_NORMAL_PRIORITY_CLASS
        command.creation_flags(0x0800_0000 | 0x0000_4000);
    }
    #[cfg(not(windows))]
    let _ = command;
}

// ---------------------------------------------------------------- download

#[derive(Serialize)]
pub struct ReaderStatus {
    /// Whether there is a version for this computer
    supported: bool,
    installed: bool,
    bytes: u64,
}

#[tauri::command]
pub async fn sheet_reader_status(app: AppHandle) -> CmdResult<ReaderStatus> {
    let root = root(&app)?;
    let (mut files, mut bytes) = (0, 0);
    dir_usage(&root, &mut files, &mut bytes);
    Ok(ReaderStatus { supported: SUPPORTED, installed: program(&root).is_file(), bytes })
}

async fn download(app: &AppHandle, reader: &SheetReader, to: &Path) -> CmdResult<()> {
    let failed = "Could not download the PDF reader";
    // The same one as the updater uses, and there can be only one. Fails if it is there already.
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
    let client = reqwest::Client::builder()
        .user_agent("cinnamon-roll")
        .connect_timeout(Duration::from_secs(30))
        .read_timeout(Duration::from_secs(30))
        .build()
        .map_err(err(failed))?;
    let response = client.get(URL).send().await.and_then(|response| response.error_for_status());
    let mut response = response.map_err(err(failed))?;
    let total = response.content_length().unwrap_or(0);
    let mut file = File::create(to).map_err(err(failed))?;
    let mut hash = Sha256::new();
    let (mut done, mut reported) = (0, 0);
    while let Some(chunk) = response.chunk().await.map_err(err(failed))? {
        reader.check_cancelled()?;
        file.write_all(&chunk).map_err(err(failed))?;
        hash.update(&chunk);
        done += chunk.len() as u64;
        if done - reported > 500_000 {
            reported = done;
            report(app, "downloading", done, total);
        }
    }
    if format!("{:x}", hash.finalize()) != SHA256 {
        return Err(format!("{failed}: what arrived is not the expected file"));
    }
    Ok(())
}

/// Takes the files out of the installer without installing anything, which
/// needs no administrator
#[cfg(windows)]
fn unpack(installer: &Path, to: &Path) -> CmdResult<()> {
    use std::os::windows::process::CommandExt;
    let system = std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into());
    let mut command = Command::new(Path::new(&system).join("System32").join("msiexec.exe"));
    // It has rules of its own for quotes, which `arg` does not follow
    command.raw_arg(format!(r#"/a "{}" /qn TARGETDIR="{}""#, installer.display(), to.display()));
    in_background(&mut command);
    let status = command.status().map_err(err("Could not unpack the PDF reader"))?;
    if !status.success() {
        return Err(format!("Could not unpack the PDF reader: Windows Installer stopped with {status}"));
    }
    Ok(())
}

#[cfg(not(windows))]
fn unpack(_installer: &Path, _to: &Path) -> CmdResult<()> {
    Err("The PDF reader needs Windows".into())
}

#[tauri::command]
pub async fn sheet_reader_install(app: AppHandle, reader: State<'_, SheetReader>) -> CmdResult<()> {
    if !SUPPORTED {
        return Err("The PDF reader needs 64-bit Windows".into());
    }
    let _busy = reader.begin()?;
    let root = root(&app)?;
    // Also clears out an older version, or one that was left half done
    remove_folder(&root)?;
    let staging = TempFolder(root.join("unpacking"));
    fs::create_dir_all(&staging.0).map_err(err("Could not create a folder for the PDF reader"))?;
    report(&app, "downloading", 0, 0);
    let installer = staging.0.join("audiveris.msi");
    download(&app, &reader, &installer).await?;

    report(&app, "unpacking", 0, 0);
    let unpacked = staging.0.join("files");
    let (from, to) = (installer, unpacked.clone());
    tauri::async_runtime::spawn_blocking(move || unpack(&from, &to))
        .await
        .map_err(err("Could not unpack the PDF reader"))??;
    reader.check_cancelled()?;
    // Moved in one step, so a folder with the version as its name is complete
    let mut moved = fs::rename(unpacked.join("Audiveris"), root.join(VERSION));
    for _ in 0..10 {
        if moved.is_ok() {
            break;
        }
        // A virus scanner can be holding on to the new files
        std::thread::sleep(Duration::from_millis(500));
        moved = fs::rename(unpacked.join("Audiveris"), root.join(VERSION));
    }
    moved.map_err(err("Could not put the PDF reader in place"))
}

#[tauri::command]
pub async fn sheet_reader_remove(app: AppHandle, reader: State<'_, SheetReader>) -> CmdResult<()> {
    let _busy = reader.begin()?;
    remove_folder(&root(&app)?)
}

#[tauri::command]
pub fn sheet_reader_cancel(reader: State<'_, SheetReader>) {
    reader.cancel();
}

// ----------------------------------------------------------------- reading

/// Follows the pages in what Audiveris prints. It names them as in
/// `[score#2]`, and says how many there are as in `| 3 sheets in C:\...`.
fn follow(line: &str, progress: &mut Progress) -> bool {
    let before = progress.clone();
    if let Some((count, rest)) = line.split("| ").nth(1).and_then(|text| text.split_once(' ')) {
        if rest.starts_with("sheets in ") || rest.starts_with("sheet in ") {
            progress.total = count.parse().unwrap_or(progress.total);
        }
    }
    if line.contains("StepMonitoring") {
        let page = line.split("[score#").nth(1).and_then(|rest| rest.split(']').next()?.parse().ok());
        progress.done = page.unwrap_or(progress.done).max(progress.done);
    }
    *progress != before
}

/// The scores in a folder, in order. A piece with several movements has one for each.
fn collect_scores(folder: &Path) -> CmdResult<Vec<Vec<u8>>> {
    let mut paths: Vec<PathBuf> = fs::read_dir(folder)
        .map_err(err("Could not read the result"))?
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.extension().is_some_and(|extension| extension == "mxl"))
        .collect();
    // So that movement 10 comes after movement 2
    paths.sort_by_key(|path| (path.as_os_str().len(), path.clone()));
    paths.iter().map(|path| fs::read(path).map_err(err("Could not read the result"))).collect()
}

fn read(app: &AppHandle, file: &[u8], extension: &str) -> CmdResult<Vec<Vec<u8>>> {
    let reader = app.state::<SheetReader>();
    let _busy = reader.begin()?;
    let root = root(app)?;
    let program = program(&root);
    if !program.is_file() {
        return Err("The PDF reader is not installed".into());
    }
    let folder = TempFolder(std::env::temp_dir().join(format!("cinnamon-roll-sheet-{}", std::process::id())));
    let failed = "Could not start the PDF reader";
    fs::create_dir_all(&folder.0).map_err(err(failed))?;
    // Its settings and logs would go to the person's own data folder otherwise
    let home = root.join("data");
    fs::create_dir_all(&home).map_err(err(failed))?;
    let input = folder.0.join("score").with_extension(extension);
    fs::write(&input, file).map_err(err(failed))?;

    let mut command = Command::new(program);
    command
        .args(["-batch", "-export", "-output"])
        .arg(&folder.0)
        .arg("--")
        .arg(&input)
        .env("APPDATA", &home)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    in_background(&mut command);
    let mut progress = Progress { stage: "reading", done: 0, total: 0 };
    let _ = app.emit("sheet-reader-progress", &progress);
    let output = {
        // Held while it starts, so that it cannot be cancelled in between and run on
        let mut slot = reader.child.lock().unwrap();
        reader.check_cancelled()?;
        let mut child = command.spawn().map_err(err(failed))?;
        let output = child.stdout.take().expect("stdout is piped");
        *slot = Some(child);
        output
    };
    let mut lines = BufReader::new(output);
    let mut line = Vec::new();
    while lines.read_until(b'\n', &mut line).is_ok_and(|read| read > 0) {
        if follow(&String::from_utf8_lossy(&line), &mut progress) {
            let _ = app.emit("sheet-reader-progress", &progress);
        }
        line.clear();
    }
    let child = reader.child.lock().unwrap().take();
    let status = child.map(|mut child| child.wait());
    reader.check_cancelled()?;

    let scores = collect_scores(&folder.0)?;
    if scores.is_empty() {
        return Err(match status {
            Some(Ok(status)) if !status.success() => "The PDF reader could not read this file".into(),
            _ => "No sheet music was found in this file".into(),
        });
    }
    Ok(scores)
}

/// Reads the sheet music in a file, which is the raw request body, with its
/// type in the `file-type` header. Returns zipped MusicXML.
#[tauri::command]
pub async fn sheet_reader_read(app: AppHandle, request: tauri::ipc::Request<'_>) -> CmdResult<Vec<Vec<u8>>> {
    let extension = request.headers().get("file-type").and_then(|value| value.to_str().ok());
    let extension = FILE_TYPES.into_iter().find(|known| Some(*known) == extension).ok_or("This type of file cannot be read")?;
    let tauri::ipc::InvokeBody::Raw(file) = request.body() else {
        return Err("Expected a binary body".into());
    };
    let file = file.clone();
    tauri::async_runtime::spawn_blocking(move || read(&app, &file, extension))
        .await
        .map_err(err("The PDF reader stopped"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn follows_the_pages() {
        let mut progress = Progress { stage: "reading", done: 0, total: 0 };
        let mut after = |line: &str| {
            let changed = follow(line, &mut progress);
            (changed, progress.done, progress.total)
        };
        assert_eq!(after("INFO  []                      Main 259  | Running in batch mode"), (false, 0, 0));
        assert_eq!(after(r"INFO  [score]                      Book 560  | 3 sheets in C:\a | b\score.pdf"), (true, 0, 3));
        assert_eq!(after("INFO  [score#1]            StepMonitoring 98   | LOAD"), (true, 1, 3));
        assert_eq!(after("INFO  [score#1]            StepMonitoring 98   | BINARY"), (false, 1, 3));
        assert_eq!(after("INFO  [score#2]            StepMonitoring 98   | LOAD"), (true, 2, 3));
    }

    #[test]
    fn does_one_thing_at_a_time_and_forgets_an_old_cancel() {
        let reader = SheetReader::default();
        let busy = reader.begin().unwrap();
        assert!(reader.begin().is_err());
        reader.cancel();
        assert!(reader.check_cancelled().is_err());
        drop(busy);
        let _busy = reader.begin().unwrap();
        assert!(reader.check_cancelled().is_ok());
    }

    #[test]
    fn puts_movements_in_order() {
        let folder = TempFolder(std::env::temp_dir().join(format!("cinnamon-roll-test-{}", std::process::id())));
        fs::create_dir_all(&folder.0).unwrap();
        for name in ["score.mvt10.mxl", "score.mvt2.mxl", "score.mvt1.mxl", "score.omr"] {
            fs::write(folder.0.join(name), name).unwrap();
        }
        let scores = collect_scores(&folder.0).unwrap();
        assert_eq!(scores, [b"score.mvt1.mxl".to_vec(), b"score.mvt2.mxl".to_vec(), b"score.mvt10.mxl".to_vec()]);
    }
}
