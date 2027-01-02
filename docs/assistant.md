# Assistant

The assistant is off to begin with, and the app shows nothing of it outside the settings. Turn it on with Settings > Assistant > Use the assistant. Turning it off again hides it and stops Claude Code; your chats are kept for next time. If you used the assistant in version 0.5.0 or earlier and it is gone after updating, turn it on there.

The Assistant tab of the sidebar (Ctrl+Shift+A) is a chat with Claude. It runs [Claude Code](https://claude.com/claude-code) as a child process, using the account already signed in on the computer, so Claude Code must be installed.

The assistant works in the open folder. Programs and permissions set up for Claude Code in that folder do not apply, since the folder may be someone else's: its `.claude` settings, hooks, skills, commands and agents are not loaded, and neither are its `CLAUDE.md` and `.mcp.json`. The assistant can read and edit files there, and it drives the app with the [`strudel` command](command-line.md): it reads the editor, puts code into it, plays it and reads back any error. It can also search the web and read pages, to look up things like a song's chords and tempo. Claude Code refuses other programs and files outside the folder. There are no approval prompts; edits to files in the open folder go through without asking.

Each message takes along the open pattern, its code, the tempo and its last error. A turn works on the tab it was sent from, even if you switch to another one. If you edit the code while the assistant works, its change is refused until it has read yours.

After a turn that changed a pattern, the chat shows the changed lines. Before and After play either version without touching the editor, and Undo puts the old code back. Code in replies can be played, inserted or copied. When a pattern fails to run, Fix this under the editor sends the error to the assistant. Messages sent while it is busy wait their turn.

A new chat offers a few messages to start from, chosen to suit the pattern. After later replies, Claude Code suggests what to ask next, shown in grey in the empty input; press Tab, or click the Tab button, to use it. This needs a version of Claude Code with `--prompt-suggestions`.

The list next to the send button, or Settings > Assistant, picks the Claude model. Left on the default, Claude Code decides. A model named in the open folder's `.claude/settings.json` is not followed.
