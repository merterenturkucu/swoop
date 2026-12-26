<p align="center"><img src="public/icon.svg" width="72" alt=""></p>
<h1 align="center">Swoop</h1>
<p align="center">Polished screen recordings on Windows, without the hours of editing.<br>Free and open source.</p>
<p align="center"><a href="https://github.com/merterenturkucu/swoop/releases/latest"><b>Download for Windows</b></a> &nbsp;|&nbsp; <a href="README.tr.md">Türkçe</a></p>

![A product demo edited in Swoop](docs/assets/film.webp)

I made this demo by typing one prompt into Swoop: *"Make this a clean product film: cut the waiting, follow the action with calm zooms and give it a soft blue background. No texts."* Claude trimmed it from 18.5 to 12.1 seconds and added the zooms. I didn't touch it afterwards. (Harbor isn't a real app. I scripted the screen and mouse movement for the demo.)

## Features

![The Swoop editor](docs/assets/editor.webp)

- **Record anything.** Capture a screen, a window or just part of the screen, with system audio and your mic.
- **Smooth cursor.** Shaky mouse movements are smoothed out, and you can change the cursor's size and style after recording.
- **Auto zoom.** Swoop zooms in where you click and type.
- **No more dead air.** Long pauses get cut and slow typing gets sped up. Parts with audio are left alone.
- **A full editor.** Trim, change speed, and add transitions, text, images, shapes, keyframes, picture-in-picture, blur, music and 33 effects.
- **MP4 export** up to 4K at 144 fps.

No account and no watermark. Your recordings stay on your PC unless you use the AI editor.

## Edit with AI

<img src="docs/assets/ai-panel.png" width="324" align="right" alt="The AI panel after an edit">

Tell it what you want, and watch the edit appear on your timeline. Swoop doesn't have its own AI service. It runs a command-line tool (CLI) you already have in the background:

| Tool | Command |
|---|---|
| [Claude Code](https://claude.com/claude-code) | `claude` |
| [Codex](https://developers.openai.com/codex/cli) | `codex` |
| Antigravity | `agy` |

- Sign in to the CLI once and you're set. Swoop never sees your password or API key.
- Pick the model and reasoning effort yourself. You can even switch tools mid-chat.
- Chats are saved with each recording, so you can pick up where you left off.
- The AI can only use Swoop's editing tools. It can't run commands, write files or browse the web.
- Don't like an edit? One <kbd>Ctrl</kbd>+<kbd>Z</kbd> undoes the whole thing.

**Privacy:** when you use the AI editor, frames and details from your recording are sent to that tool's provider through your own account, and it counts toward your usage there.

<br clear="right">

### What the AI can use

| Tool | What it does |
|---|---|
| `project` | Reads the current edit: clips, zooms, text and effects |
| `watch` | Goes through the recording: clicks, typing, pauses, audio and key frames |
| `look` | Takes a closer look at specific moments, before or after editing |
| `edit` | Makes the changes: cuts, speed, zooms, text, effects, transitions and music |
| `settings` | Lists every style setting and its limits |
| `undo` | Reverts its last edit |
| `video_file` | Opens a small copy of the video with audio (Antigravity only) |

### Use it from your coding agent

The repo comes with a skill called [`swoop-director`](.agents/skills/swoop-director/SKILL.md). With it, a coding agent can edit whatever you have open in Swoop, right from the terminal:

```powershell
npm run agent -- guide     # editing guidelines
npm run agent -- tools     # available tools
npm run agent -- watch
npm run agent -- edit --file edit.json
```

Want a different editing style? The AI follows [`director.md`](electron/ai/director.md), so just edit that file.

## Install

Grab the installer from the [latest release](https://github.com/merterenturkucu/swoop/releases/latest). It isn't code-signed yet, so Windows may show a SmartScreen warning. Click **More info**, then **Run anyway**.

Swoop is built and tested on 64-bit Windows 11. The app is available in English and Turkish.

Press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F9</kbd> to start or stop recording from anywhere, and <kbd>F1</kbd> in the editor to see all shortcuts.

## Build it yourself

You'll need Node.js 22, Rust and the Visual Studio C++ build tools.

```powershell
npm install
npm run build:engine
npm run dev
```

Run `npm test` for the tests, or `npm run build:electron` to build the installer.

Swoop uses Rust for recording, Electron and React for the app, WebGL2 for rendering, and WebCodecs and FFmpeg for export. If you'd like to contribute, [AGENTS.md](AGENTS.md) covers how it all fits together (in Turkish). Issues and pull requests are welcome!

## License

[MIT](LICENSE). Third-party licenses are listed [here](THIRD_PARTY_NOTICES.md). Swoop isn't affiliated with Screen Studio, Anthropic, OpenAI or Google.
