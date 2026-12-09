# Unified wheel zoom

User requests wheel zoom instead of scrolling and the same behavior on generation canvas. Existing node canvas has anchored wheel zoom; generation lacks it and timeline requires a modifier.

1. Reproduce missing ordinary wheel zoom in actual timeline and ShotStudio app components; add hook regressions for button wheel, custom zoom limits and timeline vertical/key preservation.
2. Extend existing navigation hook with explicit canvas/timeline surface semantics and zoom limits. Timeline consumes vertical wheel for horizontal zoom while retaining track vertical offset and all timeline edit/playback keys. Canvas retains two-axis anchoring and pan shortcuts. Normal buttons/labels may wheel-zoom; inputs/scrollable native controls/menus/dialogs retain native wheel actions.
3. Wire generation wheel/drag/key and toolbar/Fit to same hook, preserving measured node bounds and existing 25–180% range. Wire timeline to 100–500% anchored zoom, retaining hand tool and clip operations.
4. Verify focused regressions, renderer theme, root typecheck/test/build; independent spec and standards review; stacked draft PR on #690. No provider calls, media edits, dependencies or persisted identifier changes. macOS/Windows/Linux use DOM events; native hardware/distribution validation limits are explicit.
