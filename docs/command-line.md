# Command line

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
