//! Recordings, written to disk while they are being made.
//!
//! The webview sends 16-bit stereo audio in batches and each one goes straight
//! into a WAV file in the app's `recordings` folder. The header is brought up
//! to date after every batch, so whatever stops the app, the file plays.
//!
//! While a recording runs, a locked `<name>.wav.recording` file sits next to
//! it. The system drops the lock when the app goes away, so at the next launch
//! a marker that can be locked means a recording that was cut short, and one
//! that cannot belongs to another copy of the app that is still recording.
//!
//! Pattern code can call these commands like any other (see lib.rs). None of
//! them takes a path: names are made here, a recording is known by a number,
//! and it only leaves the folder for a place picked in the save dialog, which
//! opens as part of the same command.

use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{self, ErrorKind, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

use super::{err, has_extension, normalize, CmdResult};

const HEADER_BYTES: u64 = 44;
/// Two channels of two bytes each
const FRAME_BYTES: u64 = 4;
/// A WAV file gives its sizes in 32 bits, and the larger one counts 36 bytes
/// of the header too. This is a little over six hours at 48 kHz.
const MAX_AUDIO_BYTES: u64 = (u32::MAX as u64 - 36) / FRAME_BYTES * FRAME_BYTES;
/// The window sends about 100 kB at a time
const MAX_BATCH_BYTES: usize = 16 * 1024 * 1024;
const MAX_SAME_NAME: u32 = 1000;

// -------------------------------------------------------------- WAV files

fn header(sample_rate: u32, audio_bytes: u64) -> [u8; HEADER_BYTES as usize] {
    let audio_bytes = audio_bytes.min(MAX_AUDIO_BYTES) as u32;
    let mut out = [0; HEADER_BYTES as usize];
    out[0..4].copy_from_slice(b"RIFF");
    out[4..8].copy_from_slice(&(36 + audio_bytes).to_le_bytes());
    out[8..16].copy_from_slice(b"WAVEfmt ");
    out[16..20].copy_from_slice(&16u32.to_le_bytes()); // size of the format block
    out[20..22].copy_from_slice(&1u16.to_le_bytes()); // PCM
    out[22..24].copy_from_slice(&2u16.to_le_bytes()); // channels
    out[24..28].copy_from_slice(&sample_rate.to_le_bytes());
    out[28..32].copy_from_slice(&(sample_rate * FRAME_BYTES as u32).to_le_bytes()); // bytes per second
    out[32..34].copy_from_slice(&(FRAME_BYTES as u16).to_le_bytes());
    out[34..36].copy_from_slice(&16u16.to_le_bytes()); // bits per sample
    out[36..40].copy_from_slice(b"data");
    out[40..44].copy_from_slice(&audio_bytes.to_le_bytes());
    out
}

fn write_header(file: &mut File, sample_rate: u32, audio_bytes: u64) -> io::Result<()> {
    file.seek(SeekFrom::Start(0))?;
    file.write_all(&header(sample_rate, audio_bytes))
}

/// Makes the header agree with the audio that is in the file, dropping a frame
/// that was only half written. Returns the bytes of audio.
fn repair(file: &mut File) -> io::Result<u64> {
    let length = file.metadata()?.len();
    if length <= HEADER_BYTES {
        return Ok(0);
    }
    let mut found = [0; HEADER_BYTES as usize];
    file.seek(SeekFrom::Start(0))?;
    file.read_exact(&mut found)?;
    let sample_rate = u32::from_le_bytes([found[24], found[25], found[26], found[27]]);
    // Everything but the two sizes has to be as it was written here
    let expected = header(if valid_rate(sample_rate) { sample_rate } else { 0 }, 0);
    if found[..4] != expected[..4] || found[8..40] != expected[8..40] {
        return Err(io::Error::new(ErrorKind::InvalidData, "its header is damaged"));
    }
    let audio_bytes = ((length - HEADER_BYTES) / FRAME_BYTES * FRAME_BYTES).min(MAX_AUDIO_BYTES);
    file.set_len(HEADER_BYTES + audio_bytes)?;
    write_header(file, sample_rate, audio_bytes)?;
    Ok(audio_bytes)
}

fn valid_rate(sample_rate: u32) -> bool {
    (3_000..=768_000).contains(&sample_rate)
}

// ---------------------------------------------------- a running recording

fn marker_of(path: &Path) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(".recording");
    PathBuf::from(name)
}

struct Writer {
    path: PathBuf,
    file: File,
    /// Keeps the lock for as long as the recording runs
    marker: File,
    sample_rate: u32,
    audio_bytes: u64,
    max_audio_bytes: u64,
    /// The number the next batch has to carry
    next_batch: u32,
}

impl Writer {
    /// Starts an empty recording called `<name>.wav`, or `<name>-2.wav` and so
    /// on if that is taken
    fn create(dir: &Path, name: &str, sample_rate: u32) -> CmdResult<Self> {
        if !valid_rate(sample_rate) {
            return Err(format!("{sample_rate} is not a usable sample rate"));
        }
        fs::create_dir_all(dir).map_err(err("Could not create the recordings folder"))?;
        for copy in 1..=MAX_SAME_NAME {
            let path = dir.join(if copy == 1 { format!("{name}.wav") } else { format!("{name}-{copy}.wav") });
            let marker_path = marker_of(&path);
            let marker = match OpenOptions::new().write(true).create_new(true).open(&marker_path) {
                Ok(marker) => marker,
                Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(format!("Could not create a recording: {e}")),
            };
            // Another copy of the app that is just starting may have taken it for an old one
            if marker.try_lock().is_err() {
                continue;
            }
            let mut file = match OpenOptions::new().read(true).write(true).create_new(true).open(&path) {
                Ok(file) => file,
                Err(e) => {
                    let _ = fs::remove_file(&marker_path);
                    if e.kind() == ErrorKind::AlreadyExists {
                        continue;
                    }
                    return Err(format!("Could not create a recording: {e}"));
                }
            };
            if let Err(e) = write_header(&mut file, sample_rate, 0) {
                let _ = fs::remove_file(&path);
                let _ = fs::remove_file(&marker_path);
                return Err(format!("Could not write the recording: {e}"));
            }
            return Ok(Writer {
                path,
                file,
                marker,
                sample_rate,
                audio_bytes: 0,
                max_audio_bytes: MAX_AUDIO_BYTES,
                next_batch: 0,
            });
        }
        Err("There are too many recordings with the same name".into())
    }

    /// Adds a batch of audio. Returns false once the file is as long as a WAV
    /// file can be, which may leave off the end of the batch.
    fn append(&mut self, batch: u32, audio: &[u8]) -> CmdResult<bool> {
        // A gap or a repeat would be heard as a click, so say so instead
        if batch != self.next_batch {
            return Err(format!("audio arrived out of order ({batch} instead of {})", self.next_batch));
        }
        if audio.len() > MAX_BATCH_BYTES || audio.len() as u64 % FRAME_BYTES != 0 {
            return Err("the audio is not in whole stereo frames, or too long".into());
        }
        self.next_batch += 1;
        let room = (self.max_audio_bytes - self.audio_bytes) as usize;
        let audio = &audio[..audio.len().min(room)];
        if let Err(e) = self.write(audio) {
            // A full disk may still have taken part of the batch
            if let Ok(kept) = repair(&mut self.file) {
                self.audio_bytes = kept;
            }
            return Err(e.to_string());
        }
        Ok(self.audio_bytes < self.max_audio_bytes)
    }

    fn write(&mut self, audio: &[u8]) -> io::Result<()> {
        self.file.seek(SeekFrom::Start(HEADER_BYTES + self.audio_bytes))?;
        self.file.write_all(audio)?;
        // After the audio, so the header never promises more than there is
        let audio_bytes = self.audio_bytes + audio.len() as u64;
        write_header(&mut self.file, self.sample_rate, audio_bytes)?;
        self.audio_bytes = audio_bytes;
        Ok(())
    }

    /// Closes the file and returns where it is, or none if nothing was recorded
    fn finish(self) -> CmdResult<Option<PathBuf>> {
        let Writer { path, file, marker, audio_bytes, .. } = self;
        let flushed = file.sync_all();
        drop(file);
        if audio_bytes == 0 {
            let _ = fs::remove_file(&path);
        }
        // Without its marker, the next launch has nothing to report
        if flushed.is_ok() {
            drop(marker);
            let _ = fs::remove_file(marker_of(&path));
        }
        flushed.map_err(|e| format!("Could not finish {}: {e}", path.display()))?;
        Ok((audio_bytes > 0).then_some(path))
    }
}

// --------------------------------------------- recordings that were cut short

#[derive(Serialize, Debug, PartialEq)]
pub struct Recovered {
    path: String,
    /// Why it could not be repaired, if it could not
    error: Option<String>,
}

fn recover(dir: &Path) -> Vec<Recovered> {
    let mut recovered = Vec::new();
    for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
        let marker_path = entry.path();
        if !has_extension(&marker_path, &["recording"]) {
            continue;
        }
        let Ok(marker) = OpenOptions::new().write(true).open(&marker_path) else { continue };
        if marker.try_lock().is_err() {
            continue; // still being recorded
        }
        let path = marker_path.with_extension("");
        let repaired = OpenOptions::new().read(true).write(true).open(&path).and_then(|mut file| repair(&mut file));
        match repaired {
            Ok(0) => {
                let _ = fs::remove_file(&path);
            }
            Ok(_) => recovered.push(Recovered { path: path.display().to_string(), error: None }),
            Err(e) if e.kind() == ErrorKind::NotFound => {}
            Err(e) => {
                recovered.push(Recovered { path: path.display().to_string(), error: Some(e.to_string()) });
                // Another program may have it open, so try again next time
                if e.kind() != ErrorKind::InvalidData {
                    continue;
                }
            }
        }
        drop(marker);
        let _ = fs::remove_file(&marker_path);
    }
    recovered
}

// ----------------------------------------------------------------- moving

/// Moves a finished recording, replacing what is there: the save dialog has
/// asked about that. `rename` is a parameter so the tests can fail it.
fn move_file(from: &Path, to: &Path, rename: impl Fn(&Path, &Path) -> io::Result<()>) -> io::Result<()> {
    // Saved over itself. Copying and then deleting would lose it.
    if let (Ok(from), Ok(to)) = (fs::canonicalize(from), fs::canonicalize(to)) {
        if from == to {
            return Ok(());
        }
    }
    if rename(from, to).is_ok() {
        return Ok(());
    }
    // Most likely another drive. The copy gets its real name once it is whole,
    // and only then is the original deleted.
    let mut source = File::open(from)?;
    let (mut copy, partial) = create_partial(to)?;
    let copied = io::copy(&mut source, &mut copy).and_then(|bytes| {
        copy.sync_all()?;
        if bytes != source.metadata()?.len() || bytes != copy.metadata()?.len() {
            return Err(io::Error::other("the copy is not complete"));
        }
        Ok(())
    });
    drop((source, copy));
    if let Err(e) = copied.and_then(|_| fs::rename(&partial, to)) {
        let _ = fs::remove_file(&partial);
        return Err(e);
    }
    // The recording is where it was asked for, so a leftover is no failure
    let _ = fs::remove_file(from);
    Ok(())
}

/// A new file next to `to`, for a copy that is not whole yet
fn create_partial(to: &Path) -> io::Result<(File, PathBuf)> {
    let mut attempt = 1;
    loop {
        let mut name = to.as_os_str().to_owned();
        name.push(format!(".{attempt}.part"));
        let path = PathBuf::from(name);
        match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(file) => return Ok((file, path)),
            Err(e) if e.kind() == ErrorKind::AlreadyExists && attempt < MAX_SAME_NAME => attempt += 1,
            Err(e) => return Err(e),
        }
    }
}

/// The picked path, ending in .wav. The dialog only asked about replacing the
/// name as it was typed, so a longer one must not be taken already.
fn wav_path(picked: PathBuf) -> CmdResult<PathBuf> {
    if has_extension(&picked, &["wav"]) {
        return Ok(picked);
    }
    let mut name = picked.into_os_string();
    name.push(".wav");
    let path = PathBuf::from(name);
    if path.exists() {
        return Err(format!("{} already exists", path.display()));
    }
    Ok(path)
}

// --------------------------------------------------------------- commands

#[derive(Default)]
pub struct Recordings {
    running: Mutex<Option<(u32, Writer)>>,
    /// Finished this session and still in the recordings folder
    finished: Mutex<HashMap<u32, PathBuf>>,
    last_id: AtomicU32,
}

#[derive(Serialize)]
pub struct Started {
    id: u32,
    path: String,
}

fn recordings_dir(app: &AppHandle) -> CmdResult<PathBuf> {
    Ok(app.path().app_data_dir().map_err(err("No data directory"))?.join("recordings"))
}

/// `strudel-2026-01-31-18-30-00`, in UTC
fn name_for(time: SystemTime) -> String {
    let seconds = time.duration_since(UNIX_EPOCH).map_or(0, |since| since.as_secs());
    // Days to a date, counting years from March so that a leap day comes last
    let days = seconds / 86_400 + 719_468;
    let era = days / 146_097;
    let day_of_era = days % 146_097;
    let year_of_era = (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let shifted_month = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * shifted_month + 2) / 5 + 1;
    let month = if shifted_month < 10 { shifted_month + 3 } else { shifted_month - 9 };
    let year = era * 400 + year_of_era + u64::from(month <= 2);
    let (hour, minute, second) = (seconds / 3_600 % 24, seconds / 60 % 60, seconds % 60);
    format!("strudel-{year:04}-{month:02}-{day:02}-{hour:02}-{minute:02}-{second:02}")
}

/// Starts a recording in the recordings folder
#[tauri::command(async)]
pub fn recording_start(app: AppHandle, recordings: State<'_, Recordings>, sample_rate: u32) -> CmdResult<Started> {
    let mut running = recordings.running.lock().unwrap();
    // Left behind by a page that was reloaded. It stays in the folder.
    if let Some((_, old)) = running.take() {
        old.finish()?;
    }
    let writer = Writer::create(&recordings_dir(&app)?, &name_for(SystemTime::now()), sample_rate)?;
    let id = recordings.last_id.fetch_add(1, Ordering::Relaxed) + 1;
    let path = writer.path.display().to_string();
    *running = Some((id, writer));
    Ok(Started { id, path })
}

/// Adds audio to the running recording: 16-bit stereo as the raw request
/// body, with the recording and the number of the batch in the headers.
/// Returns false when the recording cannot get any longer.
#[tauri::command(async)]
pub fn recording_append(recordings: State<'_, Recordings>, request: tauri::ipc::Request<'_>) -> CmdResult<bool> {
    let number = |name: &str| -> CmdResult<u32> {
        let value = request.headers().get(name).and_then(|value| value.to_str().ok());
        value.and_then(|value| value.parse().ok()).ok_or(format!("Missing {name} header"))
    };
    let (id, batch) = (number("recording-id")?, number("recording-batch")?);
    let tauri::ipc::InvokeBody::Raw(audio) = request.body() else {
        return Err("Expected a binary body".into());
    };
    match recordings.running.lock().unwrap().as_mut() {
        Some((running, writer)) if *running == id => writer.append(batch, audio),
        _ => Err("it is no longer running".into()),
    }
}

/// Ends the recording. Returns false if it was empty, and so not kept.
#[tauri::command(async)]
pub fn recording_finish(recordings: State<'_, Recordings>, id: u32) -> CmdResult<bool> {
    let writer = recordings.running.lock().unwrap().take_if(|(running, _)| *running == id);
    let Some((_, writer)) = writer else {
        return Err("This recording is no longer running".into());
    };
    let path = writer.finish()?;
    let kept = path.is_some();
    if let Some(path) = path {
        recordings.finished.lock().unwrap().insert(id, path);
    }
    Ok(kept)
}

/// Asks where to save a finished recording and moves it there. Returns null if
/// the person cancels, which leaves it in the recordings folder.
#[tauri::command]
pub async fn recording_save(
    app: AppHandle,
    recordings: State<'_, Recordings>,
    id: u32,
) -> CmdResult<Option<String>> {
    let source = recordings.finished.lock().unwrap().get(&id).cloned().ok_or("There is no such recording")?;
    let name = source.file_name().unwrap_or_default().to_string_lossy();
    let dialog = app.dialog().file().set_title("Save Recording").set_file_name(name);
    let Some(picked) = dialog.add_filter("WAV audio", &["wav"]).blocking_save_file() else {
        return Ok(None);
    };
    let target = wav_path(normalize(&picked.into_path().map_err(err("Unusable file"))?))?;
    move_file(&source, &target, |from, to| fs::rename(from, to)).map_err(err("Could not save the recording"))?;
    recordings.finished.lock().unwrap().remove(&id);
    Ok(Some(target.display().to_string()))
}

/// Repairs recordings that a crash or closing the app cut short, and returns
/// where they are. Each is returned once.
#[tauri::command(async)]
pub fn recording_recover(app: AppHandle) -> CmdResult<Vec<Recovered>> {
    Ok(recover(&recordings_dir(&app)?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    /// A folder of its own for each test, removed afterwards
    struct TempDir(PathBuf);

    impl TempDir {
        fn new() -> Self {
            static NEXT: AtomicU32 = AtomicU32::new(0);
            let name = format!("cinnamon-recording-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed));
            let dir = std::env::temp_dir().join(name);
            fs::create_dir_all(&dir).unwrap();
            TempDir(dir)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn u32_at(bytes: &[u8], at: usize) -> u32 {
        u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap())
    }

    /// Checks that the header describes the file, and returns the audio
    fn audio_of(path: &Path) -> Vec<u8> {
        let bytes = fs::read(path).unwrap();
        assert_eq!(&bytes[0..4], b"RIFF");
        assert_eq!(&bytes[36..40], b"data");
        assert_eq!(u32_at(&bytes, 4) as usize, bytes.len() - 8);
        assert_eq!(u32_at(&bytes, 40) as usize, bytes.len() - 44);
        bytes[44..].to_vec()
    }

    fn fail_rename(_: &Path, _: &Path) -> io::Result<()> {
        Err(io::Error::from(ErrorKind::CrossesDevices))
    }

    #[test]
    fn writes_a_16_bit_stereo_header() {
        let bytes = header(44_100, 400);
        assert_eq!(&bytes[8..16], b"WAVEfmt ");
        assert_eq!(bytes[16..24], [16, 0, 0, 0, 1, 0, 2, 0]);
        assert_eq!(u32_at(&bytes, 24), 44_100);
        assert_eq!(u32_at(&bytes, 28), 176_400);
        assert_eq!(bytes[32..36], [4, 0, 16, 0]);
        assert_eq!((u32_at(&bytes, 4), u32_at(&bytes, 40)), (436, 400));
        // The longest recording still fits the 32-bit sizes
        assert!(u32_at(&header(44_100, MAX_AUDIO_BYTES), 4) > u32::MAX - 8);
    }

    #[test]
    fn is_playable_after_every_batch_and_keeps_their_order() {
        let dir = TempDir::new();
        let mut writer = Writer::create(&dir.0, "take", 48_000).unwrap();
        assert!(writer.append(0, &[1; 8]).unwrap());
        assert_eq!(audio_of(&writer.path), [1; 8]);
        assert!(writer.append(1, &[2; 4]).unwrap());
        assert_eq!(audio_of(&writer.path), [1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2]);
        assert!(writer.append(3, &[4; 4]).is_err(), "a batch is missing");
        assert!(writer.append(1, &[2; 4]).is_err(), "a batch came twice");
        assert!(writer.append(2, &[3; 3]).is_err(), "not whole frames");
        writer.append(2, &[3; 4]).unwrap();
        let path = writer.finish().unwrap().unwrap();
        assert_eq!(audio_of(&path), [1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3]);
        assert!(!marker_of(&path).exists());
    }

    #[test]
    fn stops_at_the_longest_length() {
        let dir = TempDir::new();
        let mut writer = Writer::create(&dir.0, "take", 48_000).unwrap();
        writer.max_audio_bytes = 12;
        assert!(writer.append(0, &[1; 8]).unwrap());
        assert!(!writer.append(1, &[2; 8]).unwrap());
        assert!(!writer.append(2, &[3; 8]).unwrap());
        assert_eq!(audio_of(&writer.path), [1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2]);
    }

    #[test]
    fn keeps_what_was_recorded_when_a_write_fails() {
        let dir = TempDir::new();
        let mut writer = Writer::create(&dir.0, "take", 48_000).unwrap();
        writer.append(0, &[1; 8]).unwrap();
        writer.file = File::open(&writer.path).unwrap(); // cannot be written to
        assert!(writer.append(1, &[2; 8]).is_err());
        writer.file = OpenOptions::new().read(true).write(true).open(&writer.path).unwrap();
        let path = writer.finish().unwrap().unwrap();
        assert_eq!(audio_of(&path), [1; 8]);
    }

    #[test]
    fn does_not_keep_an_empty_recording_or_reuse_a_name() {
        let dir = TempDir::new();
        let first = Writer::create(&dir.0, "take", 48_000).unwrap();
        let second = Writer::create(&dir.0, "take", 48_000).unwrap();
        assert_eq!(second.path, dir.0.join("take-2.wav"));
        assert_eq!(first.finish().unwrap(), None);
        assert_eq!(second.finish().unwrap(), None);
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 0);
        assert!(Writer::create(&dir.0, "take", 0).is_err());
    }

    #[test]
    fn recovers_a_recording_that_was_cut_short() {
        let dir = TempDir::new();
        let mut writer = Writer::create(&dir.0, "take", 48_000).unwrap();
        writer.append(0, &[1; 8]).unwrap();
        // The crash came after some audio and before the header
        writer.file.seek(SeekFrom::End(0)).unwrap();
        writer.file.write_all(&[2; 6]).unwrap();
        let path = writer.path.clone();
        drop(writer);

        let expected = Recovered { path: path.display().to_string(), error: None };
        assert_eq!(recover(&dir.0), [expected]);
        assert_eq!(audio_of(&path), [1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2]);
        assert_eq!(recover(&dir.0), [], "it is only reported once");
    }

    #[test]
    fn leaves_a_running_recording_alone() {
        let dir = TempDir::new();
        let mut writer = Writer::create(&dir.0, "take", 48_000).unwrap();
        writer.append(0, &[1; 4]).unwrap();
        assert_eq!(recover(&dir.0), []);
        assert!(marker_of(&writer.path).exists());
        writer.append(1, &[2; 4]).unwrap();
        assert_eq!(audio_of(&writer.path), [1, 1, 1, 1, 2, 2, 2, 2]);
    }

    #[test]
    fn does_not_touch_a_file_it_did_not_write() {
        let dir = TempDir::new();
        let path = dir.0.join("take.wav");
        fs::write(&path, [7; 100]).unwrap();
        fs::write(marker_of(&path), "").unwrap();
        assert!(recover(&dir.0)[0].error.is_some());
        assert_eq!(fs::read(&path).unwrap(), [7; 100]);
    }

    #[test]
    fn moves_a_recording_within_a_drive_and_across() {
        let dir = TempDir::new();
        let (from, to) = (dir.0.join("from.wav"), dir.0.join("to.wav"));
        for across in [false, true] {
            fs::write(&from, "new").unwrap();
            fs::write(&to, "old").unwrap();
            if across {
                move_file(&from, &to, fail_rename).unwrap();
            } else {
                move_file(&from, &to, |from, to| fs::rename(from, to)).unwrap();
            }
            assert_eq!(fs::read_to_string(&to).unwrap(), "new");
            assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 1, "nothing is left behind");
        }
    }

    #[test]
    fn keeps_the_original_when_it_cannot_be_moved() {
        let dir = TempDir::new();
        let from = dir.0.join("from.wav");
        fs::write(&from, "new").unwrap();
        // No such folder, so the copy cannot be made
        assert!(move_file(&from, &dir.0.join("missing").join("to.wav"), fail_rename).is_err());
        // A folder is in the way, so the copy cannot get its name
        let folder = dir.0.join("folder.wav");
        fs::create_dir(&folder).unwrap();
        fs::write(folder.join("inside"), "").unwrap();
        assert!(move_file(&from, &folder, fail_rename).is_err());
        // Saved over itself
        move_file(&from, &from, fail_rename).unwrap();
        assert_eq!(fs::read_to_string(&from).unwrap(), "new");
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 2, "no partial copy is left");
    }

    #[test]
    fn only_saves_as_wav() {
        let dir = TempDir::new();
        assert_eq!(wav_path(dir.0.join("a.WAV")).unwrap(), dir.0.join("a.WAV"));
        assert_eq!(wav_path(dir.0.join("run.bat")).unwrap(), dir.0.join("run.bat.wav"));
        fs::write(dir.0.join("a.wav"), "").unwrap();
        assert!(wav_path(dir.0.join("a")).is_err(), "nobody was asked about replacing a.wav");
    }

    #[test]
    fn names_recordings_after_the_time() {
        let at = |seconds| name_for(UNIX_EPOCH + Duration::from_secs(seconds));
        assert_eq!(at(0), "strudel-1970-01-01-00-00-00");
        assert_eq!(at(951_782_399), "strudel-2000-02-28-23-59-59");
        assert_eq!(at(951_782_400), "strudel-2000-02-29-00-00-00");
        assert_eq!(at(1_798_761_599), "strudel-2026-12-31-23-59-59");
    }
}
