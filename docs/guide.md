# Guide

Cinnamon Roll was called Strudel Desktop until version 0.2.1.

## What it does

- **Edits files in place.** Open a folder and its `.strudel` and `.js` patterns appear in the sidebar. Each file opens in its own tab, and saving writes back to the same file.
- **Keeps up with the files.** When another program or the assistant changes an open file, its tab reloads, and undo brings the old code back. A tab with unsaved edits is left alone, and saving asks before it replaces the newer version. Right-click a file in the sidebar to rename, duplicate or delete it, or press F2 or Delete. Deleted files go to the recycle bin.
- **Runs Strudel's editor.** Evaluation, note highlighting, and inline visuals such as `._punchcard()` and `._scope()` come from `@strudel/codemirror`.
- **Indents with Tab.** Tab types a tab, or indents the selected lines, and Shift+Tab takes indentation off. To move the focus out of the editor from the keyboard, press Escape and then Tab.
- **Explains the code.** Rest the mouse on a function to see what it does, its parameters and examples, or on a symbol in a pattern string, such as `*` or `<>`, to see what it means. Settings > Appearance > Explain code on hover turns this off.
- **Updates while playing.** Ctrl+Enter applies edits without restarting the pattern. Settings > Playback > Update while playing applies them on its own, half a second after you stop typing.
- **Looks after your edits.** Settings > Playback > Save files automatically saves each file a second after you edit it. It is off to begin with. Unsaved edits, including patterns that were never saved to a file, come back if the app closes unexpectedly.
- **Finds sounds.** The Sounds tab of the sidebar (Ctrl+Shift+U) lists every drum machine, sample, synth and folder sound. Search it, click a sound to hear it, and step through its variations. Click a heading to collapse or expand its group. Insert puts the sound in the code at the cursor: only its name inside a string, or a whole `s("...")` elsewhere. From the keyboard, the up and down arrows pick a sound, Enter plays it, Shift+Enter inserts it and Escape clears the search. In the list itself, left and right change the variation. Previews leave the playing pattern alone and are not recorded.
- **Writes sheet music.** View > Show or Hide Sheet Music (Ctrl+Shift+M) opens a pane that shows what is playing as notation, four cycles to a page, with a line that follows the music. Each cycle is a bar of 4/4. Each pitched sound has its own stave, and sounds played without a note share a drum stave. The key signature is the one that needs the fewest accidentals. Rhythms too irregular to write are rounded, a third line at once in the same sound can cut a held note short, and a note held for more than eight cycles drops out.
- **Imports music from other programs.** File > Import MIDI or Sheet Music turns MIDI (`.mid`), MusicXML (`.musicxml`, `.xml`, `.mxl`) and ABC (`.abc`) files into patterns, each in a new tab. On Windows it also reads printed sheet music from PDFs and pictures. See [Importing](#importing).
- **Keeps samples on disk.** Every sound is saved to a library folder the first time it plays and loads from there afterwards. Whole packs can be downloaded under Settings > Samples, and your own sample folders can be added.
- **Talks to other gear.** `.midi()` sends MIDI, and `.osc()` sends OSC over UDP directly, with no bridge program.
- **Adds effects and visuals for you.** Right-click a pattern to add a filter, reverb, delay or distortion, or a visual such as a scope or piano roll. It goes at the end of the pattern you clicked, with its value selected so you can type another. An effect that is already there is selected instead. Right-click the number in something like `.lpf(800)` to turn it into a slider. Visuals and sliders appear once the code runs.
- **Has its own volume.** The slider in the top bar sets how loud patterns and previews are, and the button beside it mutes them. In a narrow window, a volume button opens both. It is remembered between launches. Recordings are made at full level whatever it is set to, and MIDI and OSC are not affected.
- **Records.** The record button captures the master output to a WAV file. The audio is written to disk as it plays, so cancelling the save dialog or a crash does not lose it.
- **Shares its sound.** Sharing the window in Discord and similar apps shares what is playing too. WebView2 normally plays audio from a process those apps miss, so `additionalBrowserArgs` in `tauri.conf.json` turns its `AudioServiceOutOfProcess` feature off. A WebView2 update could stop honouring that.

## Importing

An imported file becomes ordinary Strudel code to edit and save. The file itself is not changed. One cycle is one bar, and each instrument is a pattern of its own, so putting `_` in front of a `$:` mutes that instrument.

- **Sounds** are picked from the sample packs and synths to suit each instrument, and drums play on a TR-909. Change `.s(...)` or `.bank(...)` to use something else.
- **Notes from a MIDI file** are moved onto a grid, down to 32nd notes and triplets when they were played by hand. How hard notes were hit becomes one `.gain()` for each instrument. Pedals, pitch bends and other controllers are left out.
- **Tempo** stays the same throughout. If it changes in the file, MIDI uses the main tempo and sheet music the first one.
- **Repeats** and numbered endings are played out. Jumps such as D.C. and Coda are not, and ornaments, dynamics and lyrics are left out.

Audio files cannot be imported. Notation programs such as MuseScore export MusicXML, and can open files that are not listed here.

### PDFs and pictures

Printed sheet music in PDF, PNG, JPEG and TIFF files is read by [Audiveris](https://github.com/Audiveris/audiveris), a free and open source program. The app offers to download it from GitHub the first time, which is 85 MB. Settings > PDF Import removes it again. It works on this computer, so your files are not sent anywhere. This needs Windows.

A page takes about 10 seconds, and longer on a slow computer. The status bar shows how far it is, with a button to cancel. If you carry on writing in the meantime, the result opens in a tab in the background.

Expect mistakes. Notes in a clean printed score mostly come out right, but some rhythms do not, and the tempo is always 120. Poor scans and photos do worse, and handwriting mostly fails. Every bar is held to its time signature, so that a mistake in one does not move the rest, which can cut notes off at the end of it. The comment at the top lists the bars whose rhythm did not add up. If you have the piece as MusicXML or MIDI, import that instead.

## Recording

Stopping a recording asks where to save it. Until then it is in the `recordings` folder of the app's data folder, `%APPDATA%\cinnamon-roll` on Windows, and cancelling the dialog leaves it there. The app does not clear out that folder.

If the app closes or crashes while recording, all but the last half second or so is kept, and the console says where it is at the next launch. A recording that cannot be written, because the disk is full for example, stops and keeps what it has. So does one that reaches 4 GB, the most a WAV file can hold: a little over six hours at 48 kHz.
