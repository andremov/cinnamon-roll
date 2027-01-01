# Cinnamon Roll

<img src="src-tauri/icons/128x128@2x.png" width="128" alt="">

An unofficial desktop editor for [Strudel](https://strudel.cc) live-coding patterns, built with Tauri 2, React and Strudel's own editor component. It was called Strudel Desktop until version 0.2.1.

## What it does

- **Edits files in place.** Open a folder and its `.strudel` and `.js` patterns appear in the sidebar. Each file opens in its own tab, and saving writes back to the same file.
- **Keeps up with the files.** When another program or the assistant changes an open file, its tab reloads, and undo brings the old code back. A tab with unsaved edits is left alone, and saving asks before it replaces the newer version. Right-click a file in the sidebar to rename, duplicate or delete it, or press F2 or Delete. Deleted files go to the recycle bin.
- **Runs Strudel's editor.** Evaluation, note highlighting, and inline visuals such as `._punchcard()` and `._scope()` come from `@strudel/codemirror`.
- **Updates while playing.** Ctrl+Enter applies edits without restarting the pattern. Settings > Playback > Update while playing applies them on its own, half a second after you stop typing.
- **Looks after your edits.** Settings > Playback > Save files automatically saves each file a second after you edit it. It is off to begin with. Unsaved edits, including patterns that were never saved to a file, come back if the app closes unexpectedly.
- **Finds sounds.** The Sounds tab of the sidebar (Ctrl+Shift+U) lists every drum machine, sample, synth and folder sound. Search it, click a sound to hear it, and step through its variations. Insert puts the sound in the code at the cursor: only its name inside a string, or a whole `s("...")` elsewhere. From the keyboard, the up and down arrows pick a sound, Enter plays it, Shift+Enter inserts it and Escape clears the search. In the list itself, left and right change the variation. Previews leave the playing pattern alone and are not recorded.
- **Keeps samples on disk.** Every sound is saved to a library folder the first time it plays and loads from there afterwards. Whole packs can be downloaded under Settings > Samples, and your own sample folders can be added.
- **Talks to other gear.** `.midi()` sends MIDI, and `.osc()` sends OSC over UDP directly, with no bridge program.
- **Records.** The record button captures the master output to a WAV file. The audio is written to disk as it plays, so cancelling the save dialog or a crash does not lose it.

## Command line

`strudel` controls the running app. It is built for scripts and coding agents: plain text out, and a non-zero exit when the app reports an error.

```
strudel status              what is open, whether it is playing, tempo
strudel code                print the code in the editor
strudel set-code <file|->   replace the editor contents (- reads stdin)
strudel play [file|-]       evaluate and play; prints the error if the code fails
strudel stop
strudel logs [count]        recent console lines
strudel open <path>         load a file from the open folder, as it is on disk
strudel save                write the editor back to the open file
strudel sounds [filter]     list sound names
```

`strudel open` refuses a file that is open with unsaved edits. Save them first, or use `strudel open --discard <path>` to drop them; the assistant cannot do that. `strudel save` fails if something else has changed the file since it was opened.

`npm run cli` builds it to `src-tauri/target/debug/strudel`. Add that folder to your `PATH` to use it from a terminal or from an agent such as Claude Code. The installer puts it next to the app, in `%LOCALAPPDATA%\Cinnamon Roll`.

The app listens on a random localhost port and requires a token. Both are written to `control.json` in the app's config folder when it starts and removed when it quits.

## Assistant

The Assistant tab of the sidebar (Ctrl+Shift+A) is a chat with Claude. It runs [Claude Code](https://claude.com/claude-code) as a child process, using the account already signed in on the computer, so Claude Code must be installed.

The assistant works in the open folder. Programs and permissions set up for Claude Code in that folder do not apply, since the folder may be someone else's: its `.claude` settings, hooks, skills, commands and agents are not loaded, and neither are its `CLAUDE.md` and `.mcp.json`. The assistant can read and edit files there, and it drives the app with the `strudel` command above: it reads the editor, puts code into it, plays it and reads back any error. It can also search the web and read pages, to look up things like a song's chords and tempo. Claude Code refuses other programs and files outside the folder. There are no approval prompts; edits to files in the open folder go through without asking.

Each message takes along the open pattern, its code, the tempo and its last error. A turn works on the tab it was sent from, even if you switch to another one. If you edit the code while the assistant works, its change is refused until it has read yours.

After a turn that changed a pattern, the chat shows the changed lines. Before and After play either version without touching the editor, and Undo puts the old code back. Code in replies can be played, inserted or copied. When a pattern fails to run, Fix this under the editor sends the error to the assistant. Messages sent while it is busy wait their turn.

A new chat offers a few messages to start from, chosen to suit the pattern. After later replies, Claude Code suggests what to ask next, shown in grey in the empty input; press Tab, or click the Tab button, to use it. This needs a version of Claude Code with `--prompt-suggestions`.

The list next to the send button, or Settings > Assistant, picks the Claude model. Left on the default, Claude Code decides. A model named in the open folder's `.claude/settings.json` is not followed.

## Recording

Stopping a recording asks where to save it. Until then it is in the `recordings` folder of the app's data folder, `%APPDATA%\com.strudel-desktop.app` on Windows, and cancelling the dialog leaves it there. The app does not clear out that folder.

If the app closes or crashes while recording, all but the last half second or so is kept, and the console says where it is at the next launch. A recording that cannot be written, because the disk is full for example, stops and keeps what it has. So does one that reaches 4 GB, the most a WAV file can hold: a little over six hours at 48 kHz.

## Develop

```
npm install
npm run tauri:dev
```

`npm run tauri:build` produces an installer in `src-tauri/target/release/bundle/nsis`.

## Release

Windows only for now. Installed copies check this repo's latest release each time they start.

1. `npm run set-version 0.2.0`, then commit.
2. `git tag v0.2.0`, then push the commit and the tag. The Release workflow builds and signs the installer and leaves it as a draft release.
3. Try the draft's installer, then publish it. Installed copies offer the update from then on.

The `TAURI_SIGNING_PRIVATE_KEY` repository secret signs updates. Its public half is in `tauri.conf.json`. Without the private key, installed copies cannot be updated any more, so keep a backup.

`python scripts/icon.py` renders the app icon into `src-tauri/icons`, with a simpler version for 32 pixels and under. It needs numpy and Pillow.

## Layout

- `src/components/` holds the UI: the top bar with the menus and playback, the tabs of open patterns, the editor, the console, the settings dialog, and the sidebar on the right that switches between the file tree, the sounds and the assistant. The sidebar and the console can be dragged to resize; `src/hooks/useResizable.tsx` remembers their sizes.
- `src/strudel/` holds the Strudel setup, the list of sounds and their previews, the sample library, OSC and the recorder.
- `src/updates.ts` checks for new versions and installs them.
- `src/hooks/useWorkspace.ts` holds the open tabs, and reads and writes their files.
- `src/native.ts` wraps the Rust commands in `src-tauri/src/lib.rs`. Renaming, duplicating and deleting files is in `src-tauri/src/files.rs`.
- `src-tauri/src/control.rs` is the local server behind the command-line tool, whose source is `src-tauri/src/bin/strudel.rs`. `src/hooks/useControl.ts` answers its requests in the window.
- `src-tauri/src/recording.rs` writes recordings to disk and repairs the ones that were cut short; `src/hooks/useRecorder.ts` is the record button's side of it.
- `src-tauri/src/agent.rs` runs Claude Code for the assistant; `src/components/AgentPanel.tsx` is the chat, with its parts in `src/components/assistant/`. `src/hooks/useAssistantEditor.ts` ties each turn to a tab and keeps what it changed.

Pattern code is arbitrary JavaScript, so the Rust side only reads and writes inside the open folder or at a path picked in a native dialog, and in the folder it only writes pattern files. Recordings go to the app's own folder, and from there only to a place picked in the save dialog.

## License

AGPL-3.0, the same as Strudel.
