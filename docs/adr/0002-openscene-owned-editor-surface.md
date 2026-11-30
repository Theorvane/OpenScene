# ADR 0002: Replace pinned OpenCut presentation with an OpenScene-owned editor surface

- Status: Accepted (supersedes [ADR 0001](0001-opencut-presentation-boundary.md))
- Date: 2026-11-30
- Tracking: `THE-45`

## Context

[ADR 0001](0001-opencut-presentation-boundary.md) originally separated OpenScene's project authority from pinned presentation components imported from the `external/opencut` submodule (`EditorWorkspace`, `EditorToolRail`, `MediaLibrary`, and `EditPointNavigation`).

Maintaining an external fork submodule solely for four presentation components introduced unnecessary repository coupling, prevented direct ownership of accessible editor controls and layout tokens, and left the desktop build dependent on an external submodule slated for deletion.

## Decision

1. **Remove `external/opencut`**: Delete the `external/opencut` Git submodule, its TypeScript include path, its `electron-builder.yml` license resource entry, and its verification snapshot steps.
2. **Own the editor presentation surface in OpenScene**: Implement OpenScene-owned presentation components directly under `src/renderer/src/editor/workbench/` for OpenScene's host contracts and `--os-ui-*` / theme tokens:
   - `EditorWorkbenchShell.tsx` and `editorWorkbenchLayout.css` (workbench grid layout, dock/inspector placement states, and narrow-window stacking)
   - `EditorToolRail.tsx` (accessible vertical tool-rail tabs)
   - `EditorMediaLibrary.tsx` (accessible media and audio asset bin)
   - `EditorEditPointNavigation.tsx` (accessible previous/next edit-point controls)
   - `TimingCommitField.tsx` (accessible seconds commit field with explicit `Apply` button, `<output>` committed readout, finite `[minMs, maxMs]` clamping, and gesture-scoped single-commit deduplication)
   - `PlayheadScrubber.tsx` (single native `<input type="range">` timeline playhead scrubber and `<output>` readout, replacing pointer-only ruler slider semantics)
3. **Preserve single project authority**: `useTimelineEditor`, shared timeline/canvas rules in `src/shared/`, single Undo/Redo history, explicit Save/dirty state, `sourcePreview` clock separation, and main-process FFmpeg/export services remain unchanged.

## Provenance

The new workbench modules under `src/renderer/src/editor/workbench/` were written directly in this repository for OpenScene's existing controller props, CSS classes, and accessibility contracts. No files from `external/opencut` are copied into or compiled by OpenScene. Retained third-party dependencies (`rea-video` audit resources, `external/ffmpeg-skill`, `external/autoclip`, and direct npm dependencies) remain documented with their notices in `THIRD_PARTY_NOTICES.md` and `UPSTREAM_PINS.md`.

## Consequences

- Fresh checkouts no longer require `external/opencut` to typecheck, test, or build OpenScene.
- Editor accessibility contracts (explicit timing commit, numeric playhead seek, single native playhead slider, and keyboard navigation) are owned and tested directly inside OpenScene.
- Historical audit records (such as `docs/fork-cleanup-556.md` and `docs/evidence/fork-cleanup-556/`) remain intact as point-in-time historical evidence.

See [shared project architecture](../architecture/editor-project.md) and [editor presentation history](../opencut-integration.md).
