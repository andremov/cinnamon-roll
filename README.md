# <img src="src-tauri/icons/128x128.png" width="40" alt=""> Cinnamon Roll

Live-code music with [Strudel](https://strudel.cc) in a desktop app, with your patterns saved as files on your computer.

![Typing a bassline into a playing drum pattern in Cinnamon Roll, then opening the list of sounds](docs/demo.gif)

**[Download for Windows](https://github.com/andremov/cinnamon-roll/releases/latest)**. The installer is about 4 MB, and the app is free and open source.

The installer has no code-signing certificate yet, so Windows may warn you about it. Choose More info, then Run anyway. The app checks for new versions when it starts.

## Why not just use the website?

[strudel.cc](https://strudel.cc) is great, and the code you write is the same in both. The app adds these:

- **Your patterns are files.** Open a folder, edit in tabs, and keep it all in git. If another program changes a file, its tab reloads.
- **Samples stay on disk.** Each sound is saved the first time it plays. You can download whole packs before a gig.
- **You can record.** One button captures the master output to a WAV file. If the app crashes, you lose about the last half second.
- **You can search every sound.** Click one to hear it over the playing pattern, then insert it at the cursor.
- **It talks to other gear.** `.midi()` sends MIDI, and `.osc()` sends OSC without a bridge program.
- **There is an AI assistant, if you want one.** It is off and out of sight until you turn it on in Settings > Assistant. Claude can write, play and fix patterns with you, and you can compare or undo what it changed. It needs [Claude Code](https://claude.com/claude-code). Everything else works without it.

## Make some noise

This is the pattern from the recording above. Paste it into a new tab and press Ctrl+Enter:

```js
setcpm(124/4)

stack(
  s("bd*4, [~ cp]*2").bank("RolandTR909").color("hotpink"),
  s("hh*8").bank("RolandTR909").gain(0.4).color("cyan"),
  note("<c2 eb2 g1 bb1>(5,8)").s("sawtooth").lpf(600).color("gold"),
)._punchcard({ width: 760, height: 160 })
```

Change `600` to `2000` and press Ctrl+Enter again. The pattern keeps playing with the brighter bass. Ctrl+. stops it.

New to Strudel? Start with [its tutorial](https://strudel.cc/workshop/getting-started/).

## More

- [Guide](docs/guide.md): every feature, with shortcuts and settings
- [Assistant](docs/assistant.md): what Claude can and cannot do in your folder
- [Command line](docs/command-line.md): control the app from scripts and coding agents
- [Privacy](docs/privacy.md): what the app and the website send, and how to turn it off
- [Contributing](CONTRIBUTING.md): build it, release it, and find your way around the code

Cinnamon Roll is unofficial and not affiliated with the Strudel project.

## Support

Cinnamon Roll is free, and there is no paid version. If you like it, star the repo, [report what breaks](https://github.com/andremov/cinnamon-roll/issues), or show it to someone else who live-codes.

You can also [sponsor it on GitHub](https://github.com/sponsors/andremov) or [leave a tip on Ko-fi](https://ko-fi.com/andremov). The money goes first towards a code-signing certificate, so that Windows has less reason to warn people about the installer.

It is built on Strudel. [Strudel and TidalCycles have their own fund](https://opencollective.com/tidalcycles), which pays for work on both.

## License

Copyright (C) 2024 Cinnamon Roll Contributors.

[AGPL-3.0](LICENSE), the same as Strudel. You can use version 3 or any later version.
