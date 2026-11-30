# OpenScene-owned editor presentation (OpenCut retirement)

OpenScene previously imported editor presentation components from the pinned `external/opencut` Git submodule. That submodule has been removed and replaced by OpenScene-owned components under `src/renderer/src/editor/workbench/`.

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
