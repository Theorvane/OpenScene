# Third-party notices and license inventory

## rea-video audit resources

Official source https://github.com/JuneYaooo/rea-video at
`c11f1bd8fd3edd26a40e8f45be828be685417700`, Copyright 2026 JuneYaooo,
Apache License 2.0. Byte-identical LICENSE, NOTICE and pyproject audit resources
are preserved in `resources/rea-video/` with SHA-256 in `UPSTREAM.json` and
packaged under `licenses/rea-video`. No upstream Python, models or sample media
are included or executed. The local measured FFmpeg adapter is OpenScene code;
it does not implement the upstream semantic pipeline. Transitive dependencies
and model weights have separate, unreviewed distribution conditions; see
`docs/rea-video-analysis.md`.

This file records software deliberately used by this fork. It is an engineering inventory, not legal advice. Preserve the upstream `LICENSE` file and all required notices when redistributing the application.

## Application source

OpenScene is used as the application base under the MIT License.

- Project: https://github.com/Theorvane/openscene
- Copyright: 2026 Theorvane
- Pinned source: see `UPSTREAM_PINS.md`
- License text: `LICENSE`

No source from CutAgent, Weave, AutoVio, Velorn, Milimo Video, ComfyUI, Wan, whisper.cpp or LTX-Video has been copied into this repository.

## OpenCut presentation attribution (MIT notice retained)

OpenScene previously compiled editor presentation components from a pinned `external/opencut` Git submodule. The `external/opencut` submodule, remote fork dependency, TypeScript external include, and submodule archive steps have been removed; OpenScene now owns and maintains its workbench presentation modules directly under `src/renderer/src/editor/workbench/` (see `docs/adr/0002-openscene-owned-editor-surface.md`).

Because those workbench modules (`EditorWorkbenchShell`, `EditorToolRail`, `EditorMediaLibrary`, `EditorEditPointNavigation`, `editorWorkbenchLayout.css`) replaced and adapted presentation interfaces and layout patterns previously hosted across the MIT-licensed OpenCut component boundary, OpenScene retains the OpenCut copyright and MIT permission notice in this inventory and in packaged builds:

- Upstream project: https://github.com/OpenCut-app/OpenCut
- Former pinned revision: `56fd309f648b129db3348728ba90a825cbaebc04`
- Copyright: 2026 OpenCut
- License: MIT
- Tracked repository license text: `resources/licenses/OpenCut-LICENSE.txt`
- Desktop package license text: `licenses/OpenCut-LICENSE.txt`

Keep the OpenCut copyright and MIT permission notice with redistributed copies of the desktop app. The packaged `THIRD_PARTY_NOTICES.md` and `licenses/OpenCut-LICENSE.txt` are included as resources.

## Direct JavaScript dependencies

The installed direct dependencies were inspected from their package manifests on 2026-09-02.

| Package group | Installed license |
|---|---|
| React, React DOM | MIT |
| Electron, electron-builder, electron-updater, electron-vite | MIT |
| Vite, Vitest and `@vitejs/plugin-react` | MIT |
| LangChain provider/core packages and LangGraph | MIT |
| `@theorvane/type-mcp` | MIT |
| Zod | MIT |
| TypeScript | Apache-2.0 |
| `@types/node`, `@types/react`, `@types/react-dom` | MIT |

Before a release, generate and review a complete transitive dependency report rather than relying only on this direct-dependency summary.

## System FFmpeg used for development

The current development machine uses `ffmpeg 9.0.1-full_build-www.gyan.dev` installed through winget package `Gyan.FFmpeg`.

Its configuration includes `--enable-gpl`, `--enable-version3`, `--enable-static`, `libx264`, `libx265` and `libass`. It is a system development dependency and is not copied into this repository. Bundling this build into an installer is not approved by this inventory.

For distribution, choose and document one of these paths:

1. require a user-provided FFmpeg installation;
2. ship a separately reviewed LGPL-compatible build with only the required codecs; or
3. accept the applicable GPL obligations for a bundled GPL build.

## Local transcription runtime

The optional setup script downloads pinned whisper.cpp binaries and model files into ignored local storage. Runtime and model provenance are recorded by scripts/install-transcription-runtime.ps1.

## ffmpeg-skill repository tools and workflow

- Upstream: https://github.com/kajisho5/ffmpeg-skill
- Version: 3.13.1; commit: 3145261a1c19f399b9520fad7fdac741871e1426
- Copyright: 2026 kajisho5
- License: MIT; complete notice: `external/ffmpeg-skill/LICENSE`
- Snapshot provenance and file hashes: `.agents/skills/ffmpeg-skill/UPSTREAM.json`

The repository includes the Python tools and documentation for coding-agent use. The packaged app uses only a compact adapted editing workflow, not the upstream scripts or MCP server. See `docs/ffmpeg-skill-integration.md`.

MIT License

Copyright (c) 2026 kajisho5

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## AutoClip

AutoClip, copyright (c) 2024 AutoClip Team, MIT. Source: https://github.com/zhouxiaoka/autoclip. Pinned source and full license: `external/autoclip/LICENSE`. OpenScene does not automatically execute the upstream runtime.

Pinned version: 1.5.9, commit `39c856b0277cd22e730002f693ca333da1f625ba`. Desktop packages include the complete copyright and MIT permission/warranty notice at `licenses/AutoClip-LICENSE.txt`, alongside this inventory. The local shorts workflow calls OpenScene's shared source-range planner and existing editing/export code; it does not launch the upstream Python pipeline or redistribute its runtime/model dependencies.

## Open Slate outlined wordmark

The owner-selected oscld-2 OpenScene brand kit uses outlined Inter 4.001 (weight 600, optical size 32). Copyright 2020 The Inter Project Authors (https://github.com/rsms/inter). Inter is licensed under the SIL Open Font License 1.1; the complete license is retained at `resources/brand/open-slate/Inter-OFL.txt` and included in desktop packages at `licenses/Inter-OFL.txt`. No font is loaded at runtime. Original kit geometry, palette, licensing notes and asset hashes are retained in `resources/brand/open-slate/manifest.json` (packaged at `licenses/open-slate-manifest.json`); adopted files and aliases are mapped in `resources/brand/open-slate/asset-map.json`.
