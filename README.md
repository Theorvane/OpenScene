<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="resources/brand/open-slate/openscene-lockup-dark.svg" />
    <img src="resources/brand/open-slate/openscene-lockup-light.svg" alt="OpenScene" width="360" />
  </picture>
</h1>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-6366f1?style=flat" alt="MIT license" /></a>
  <img src="https://img.shields.io/badge/macOS%20%7C%20Windows%20%7C%20Linux-6366f1?style=flat" alt="Desktop: macOS, Windows and Linux" />
</p>

<h2 align="center">Your footage. Your words. One edit.</h2>

<p align="center">
  An open-source desktop studio for creating, editing and publishing video with an editing assistant, a precise timeline, and a connected node canvas.<br />
  Start with your own media or optional approved generation. Describe the change, review it, and keep refining the same project.
</p>

<p align="center">내 영상으로 시작해, 말로 편집하고 타임라인과 노드로 다듬으세요.</p>

<p align="center">
  <a href="https://github.com/Theorvane/OpenScene/releases"><strong>Download</strong></a> ·
  <a href="#run-from-source"><strong>Run from source</strong></a> ·
  <a href="docs/README.md"><strong>Documentation →</strong></a>
</p>

<p align="center">
  <img src="docs/assets/screenshots/editor.jpg" alt="OpenScene editing an interview with a Program Monitor, multi-clip timeline, project tree and media library" width="1440" />
</p>

## One project, three ways to work

### Describe the edit

<p align="center">
  <img src="docs/assets/screenshots/chat.jpg" alt="OpenScene editing assistant showing an illustrative offline review plan with demo interview footage and the media library" width="1440" />
</p>

*Actual app UI with an illustrative offline conversation fixture. No model was called and no edits were applied.*

Ask the editing assistant to trim a sequence, adjust the picture, add captions, or make shorts from your footage. Review proposed changes and approve the work. The agent uses the editor's shared project tools; rejected edit batches do not save partial changes.

Connect a supported model provider, configure a local Ollama model, or use a supported installed CLI runtime. Available tools depend on the chosen connection. [Agent capabilities →](docs/hybrid-ai-editor-direction.md)

<table>
<tr>
<td width="38%" valign="middle">

### Refine on the timeline

Trim, split and arrange clips. Adjust speed, colour, picture transforms and audio. Style titles and captions, then review the cut in the Program Monitor.

Save the project and export an MP4 with FFmpeg. Original media stays intact.

[Editing guide →](docs/editor-menu-layout.md)

</td>
<td width="62%">
  <img src="docs/assets/screenshots/editor.jpg" alt="Timeline editing in OpenScene with source clips and a caption track" width="100%" />
</td>
</tr>
<tr>
<td width="38%" valign="middle">

### Connect the workflow

See your sequence as connected sources and processing blocks. Join clips, mix audio, trim, change speed, transform the picture, or build picture in picture.

Apply a workflow to materialize its output on the timeline. The graph and the saved edit belong to the same project.

[Canvas workflows →](docs/canvas-workflows.md)

</td>
<td width="62%">
  <img src="docs/assets/screenshots/canvas.jpg" alt="OpenScene Canvas showing the demo interview and cutaway sequence as connected nodes" width="100%" />
</td>
</tr>
</table>

### Turn a long video into shorts

Request shorts from the current edit. AutoClip uses the timeline and its audio mix, transcribes the source, selects candidate ranges, and can create editable child edits and export MP4s. Review and refine the results in the same workspace.

Selection depends on transcript evidence and the configured model; it can return fewer clips or none. Portrait framing uses contain fit, without automatic subject tracking. [Current shorts scope →](docs/local-shorts-backend.md)

### Make the workspace yours

Open **Settings → Appearance** to choose Theorvane, Catppuccin, Tokyo Night, Nord, GitHub, Gruvbox or Solarized. Each family supports light, dark and system appearance. The default Theorvane family pairs calm surfaces with Signal Magenta / Pink accents and the Open Slate mark.

<p align="center">
  <a href="docs/assets/screenshots/themes/theorvane-light.png"><img src="docs/assets/screenshots/themes/theorvane-light.png" alt="Theorvane light applied to the native OpenScene Appearance settings, with all seven theme choices visible" width="100%" /></a>
</p>

<p align="center">
  <a href="docs/assets/screenshots/themes/theorvane-dark.png"><img src="docs/assets/screenshots/themes/theorvane-dark.png" alt="Theorvane dark applied to the same OpenScene settings, with pink selection and action accents" width="100%" /></a>
</p>

*Actual desktop app captures with an isolated empty profile. [Browse the other six applied themes and full-size images →](docs/design/signal-magenta.md#applied-theme-gallery)*

Adjust panels and shortcuts, and connect your preferred editing model in Settings.

Also included:

- **Project and edit tree** — organize projects, switch edit versions, and keep each edit's conversation with its work.
- **AI narration and optional generation** — [OpenAI and ElevenLabs APIs](docs/voice-generation.md) generate approved voice previews that you can save and place on the timeline. Google Flow images/video, Gemini reference images and cloud video are separate optional paid paths; each invocation requires fresh main-process approval, and separate API keys and provider charges apply.
- **Publishing delivery** — save an exported MP4 or send an approved export to connected YouTube, Instagram Reels and TikTok inbox accounts. External public media hosting is off by default.
- **Local transcription** — whisper.cpp and FFmpeg turn source speech into editable captions.
- **Connected model choices** — use your own provider account or a configured local model. Provider availability and charges depend on your connection.
- **Skills and MCP** — discover registered editing capabilities and apply validated, atomic project edits. [Tool boundaries →](docs/hybrid-ai-editor-direction.md)

## Run from source

Use Node.js 22 or newer. Initialize the pinned skill submodules before installing dependencies:

```sh
git -c core.autocrlf=false clone --recurse-submodules https://github.com/Theorvane/OpenScene.git
cd OpenScene
npm ci
npm run dev
```

For an existing checkout, initialize submodules with `git -c core.autocrlf=false submodule update --init --recursive`. Preserving line endings matters for the pinned source checksums on Windows.

Open **Settings → Local Tools** to check or install FFmpeg and whisper.cpp. macOS installation uses an existing Homebrew installation; Linux system packages may require desktop administrator authorization. Title and caption export requires an FFmpeg build with `drawtext`; OpenScene prefers Homebrew's `ffmpeg-full` on macOS. [Runtime setup and platform requirements →](docs/desktop-runtime-installation.md)

```sh
npm run typecheck
npm test
npm run build
```

`npm run build` creates app output in `out/`; `npm run package` creates desktop packages. See [CONTRIBUTING.md](CONTRIBUTING.md) for development and pull-request conventions.

## Your media stays yours

Projects, imported media, transcripts and exports are stored locally. Connected model requests may send authorized project context, sampled frames and transcripts to your chosen provider. Optional generation sends only the approved prompt, script or selected reference frames to the chosen provider after fresh per-invocation approval; a local project does not make every provider request local.

OpenScene is an active desktop creation, editing and publishing studio for macOS, Windows and Linux; mobile apps are deferred. Optional paid generation is available only through separately approved requests. MiniMax REA paid execution remains disabled (`paidExecutionAllowed: false`), and external public media hosting is off by default. Program Monitor is a best-effort preview; the saved FFmpeg MP4 is the supported final output.

## Documentation & contributing

[Documentation index](docs/README.md) · [Architecture](docs/architecture/editor-project.md) · [Canvas workflows](docs/canvas-workflows.md) · [Contributing](CONTRIBUTING.md) · [Report an issue](https://github.com/Theorvane/OpenScene/issues)

Screenshots show the development build using an isolated demo project, not private user projects. The sample clips are AI-generated footage supplied by the [FFmpeg skill demo](https://github.com/kajisho5/ffmpeg-skill/blob/3145261a1c19f399b9520fad7fdac741871e1426/demos/footage/README.md); they demonstrate editing imported media, not video generation. See [screenshot notes](docs/assets/screenshots/README.md).

## License

OpenScene is open source under the [MIT License](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md).
