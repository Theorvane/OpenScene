# OpenScene-owned editor presentation (OpenCut retirement)

OpenScene previously imported editor presentation components from the pinned `external/opencut` Git submodule (formerly pinned at `56fd309f648b129db3348728ba90a825cbaebc04`). The `external/opencut` submodule, remote fork dependency, `tsconfig.web.json` external include, and archive verification steps have been removed; OpenScene owns and maintains its workbench presentation modules under `src/renderer/src/editor/workbench/`.

Because those workbench modules replaced and adapted presentation interfaces and layout patterns previously hosted from the MIT-licensed OpenCut component boundary, OpenScene retains the OpenCut copyright and MIT permission notice in [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) and packages the local tracked [resources/licenses/OpenCut-LICENSE.txt](../resources/licenses/OpenCut-LICENSE.txt) as `licenses/OpenCut-LICENSE.txt`.

See [ADR 0002: Replace pinned OpenCut presentation with an OpenScene-owned editor surface](adr/0002-openscene-owned-editor-surface.md) (which supersedes [ADR 0001](adr/0001-opencut-presentation-boundary.md)) and [shared project architecture](architecture/editor-project.md).

## Current Ownership

| Responsibility | Owner |
| --- | --- |
| Editor workbench shell, tool rail, media library, edit-point navigation, accessible timing commit fields, and native playhead scrubber | OpenScene (`src/renderer/src/editor/workbench/`). |
| Project identity, timeline state, graph, processing and editing decisions | OpenScene controller (`useTimelineEditor`) and shared core (`src/shared/`). |
| Canvas library, blocks, node layout and workflow application | OpenScene UI and shared rules. |
| Local files, credentials, FFmpeg, transcription and agent tools | OpenScene main process (`src/main/`). |

## Editing surfaces

Timeline combines `EditorWorkbenchShell` with OpenScene's left dock (`EditorToolRail` + `EditorMediaLibrary`), Program Monitor, Inspector (`TimingCommitField` + `Playhead (s)` jump), and multitrack `TimelineCanvas` (`PlayheadScrubber` + `EditorEditPointNavigation`). OpenScene theme tokens style the entire interface.

Canvas switches the central workspace to OpenScene's node graph. Applying a graph updates the same authoritative timeline used by preview and FFmpeg export.

Agent tools save pending project edits before execution and notify the host after mutations. Filmstrips and waveforms use validated `video-tool-asset:` URLs, never exposed filesystem paths.
