# Contributing

Cinnamon Roll is built with Tauri 2, React and Strudel's own editor component.

## Develop

```
npm install
npm run tauri:dev
```

`npm run tauri:build` produces an installer in `src-tauri/target/release/bundle/nsis`.

## Tests

```
npm test
npm run test:native
```

The first runs the interface tests, the second the Rust ones.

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
- `src/strudel/score.ts` turns a pattern into notation, and `src/strudel/engrave.ts` draws it with VexFlow in `src/components/SheetMusic.tsx`.
- `src/import/` reads MIDI, MusicXML and ABC files. Each format has a reader that produces a `Score`, which `toStrudel.ts` writes as code. PDFs go through Audiveris first, which `src-tauri/src/sheet_reader.rs` downloads and runs. To use a newer version of it, change the version, the address and the checksum at the top of that file.
- `src/updates.ts` checks for new versions and installs them.
- `src/lib/usage.ts` sends usage data to PostHog for people who agreed to it. The project key is in `src/lib/posthog.ts` for the app and at the top of `site/analytics.js` for the website; nothing is sent where it is empty. Development builds never send any.
- `src/hooks/useWorkspace.ts` holds the open tabs, and reads and writes their files.
- `src/native.ts` wraps the Rust commands in `src-tauri/src/lib.rs`. Renaming, duplicating and deleting files is in `src-tauri/src/files.rs`.
- `src-tauri/src/control.rs` is the local server behind the command-line tool, whose source is `src-tauri/src/bin/strudel.rs`. `src/hooks/useControl.ts` answers its requests in the window.
- `src-tauri/src/recording.rs` writes recordings to disk and repairs the ones that were cut short; `src/hooks/useRecorder.ts` is the record button's side of it.
- `src-tauri/src/agent.rs` runs Claude Code for the assistant; `src/components/AgentPanel.tsx` is the chat, with its parts in `src/components/assistant/`. `src/hooks/useAssistantEditor.ts` ties each turn to a tab and keeps what it changed.

Pattern code is arbitrary JavaScript, so the Rust side only reads and writes inside the open folder or at a path picked in a native dialog, and in the folder it only writes pattern files. Recordings go to the app's own folder, and from there only to a place picked in the save dialog.
