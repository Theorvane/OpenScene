# Rendered Clip Composition Plan

**Goal:** Insert previously rendered intro/chapter assets from related edit tabs without manual media import, through one approved atomic child-edit batch.

**Architecture:** Add typed optional imports to the shared createProjectEdit contract: source project/asset IDs plus an operation alias. Main verifies same-family ownership, resolves safe stored media metadata and creates fresh asset IDs/paths. ProjectStore stages all original and additional assets and publishes one validated child only after copying succeeds. Shared `timeline.insertGap` splits/ripples all tracks, titles/captions and animation keys; `clip.add` places imported aliases; existing `title.remove` removes selected lower titles. Agent discovery shows descending-clock insertion to avoid cumulative timestamp mistakes. Existing canvas source snapshots remain deliberate; use `canvas.refreshSources` explicitly when adopting the assembled edit as the processing baseline.

**Semantics:** Four-second intro plus four two-second chapter cards adds 12 seconds. Original media source ranges and synchronized video/separate audio remain intact. Paused captions split across gaps; animation boundary values preserve continuity. Different projects and raw paths/metadata cannot be imported. Missing/cancelled/invalid copies publish no partial edit. New version semantics preserve parent and rendered source tabs.

**Tasks:** Red tests for shared ripple timing/speed/keyframes/captions and atomic imported composition; implement shared contract/main staging/pure operation; advertise through capability discovery and agent/Style Cut guidance; verify root typecheck/tests/build, independent spec/standards review and platform CI. Stack on #684.

**Limits:** No actual user-media edits, provider calls, rendering or dependency installs during implementation. Test media is inert unless an explicitly local FFmpeg verification is separately performed. Windows/macOS/Linux use existing guarded asset handles and portable generated paths.
