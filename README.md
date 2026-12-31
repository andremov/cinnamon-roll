# Strudel Desktop

A desktop editor for [Strudel](https://strudel.cc) live-coding patterns, built with Tauri 2, React and Strudel's own editor component.

## What it does

- **Edits files in place.** Open a folder and its `.strudel` and `.js` patterns appear in the sidebar. Saving writes back to the same file.
- **Runs Strudel's editor.** Evaluation, note highlighting, and inline visuals such as `._punchcard()` and `._scope()` come from `@strudel/codemirror`.
- **Keeps samples on disk.** Every sound is saved to a library folder the first time it plays and loads from there afterwards. Whole packs can be downloaded from the Samples panel, and your own sample folders can be added.
- **Talks to other gear.** `.midi()` sends MIDI, and `.osc()` sends OSC over UDP directly, with no bridge program.
- **Records.** The record button captures the master output to a WAV file.

## Develop

```
npm install
npm run tauri:dev
```

`npm run tauri:build` produces an installer.

## Layout

- `src/components/` holds the UI: editor, file tree, transport and the bottom panel.
- `src/strudel/` holds the Strudel setup, the sample library, OSC and the recorder.
- `src/native.ts` wraps the Rust commands in `src-tauri/src/lib.rs`.

Pattern code is arbitrary JavaScript, so the Rust side only reads and writes inside the open folder or at a path picked in a native dialog.

## License

AGPL-3.0, the same as Strudel.
