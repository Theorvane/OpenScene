# Compact Properties panel

Issue #707 follows the fade controls in #705/#706. The desktop editor uses
`--unified --left-hidden`, because the app shell owns the media dock. At narrow
container sizes the old flex fallback gave the monitor a 360px minimum and the
timeline a 280px minimum; Properties followed below the available area with a
zero-height content scroller. The retained `--tools-right` layout also omitted
an explicit row for its compact inspector.

The fix reserves a bounded Properties row in compact desktop editing layouts,
with one internal scroll region. Hidden/floating inspectors and Canvas/Shorts
are excluded. Wide layouts retain their existing dock positions. Fade fields
now have visible labels as well as accessible names; timing/save semantics are
unchanged. No media, project data, runtime, permission or package changes.

## Verification

- Red/green UI regression checks both visible fade labels; existing commit/reset
  behavior remains covered.
- Production CSS and the actual server-rendered ClipFadeControls were exercised
  in a standalone Chromium shell fixture using the production desktop classes.
  This is a layout fixture, not a complete Electron application run.
- At 720×480, the original Properties wrapper started at y=640 and its content
  height was 0. With the fix, the wrapper starts at y=288 with height 192;
  the final control is reachable by scrolling inside it.
- Container sizes 360×360, 720×480, 1000×560 and 1200×720 passed in light and dark
  themes. Each had a positive content height and could scroll to the last control.
  The smallest size is a stress test, not a mobile product surface.
- Root typecheck and build passed. Root tests passed: 1817 tests with 12
  existing platform/optional skips; the focused UI/layout/theme run passed 69
  tests. Independent review found no remaining actionable issues after checking
  actual desktop selectors and the retained dock layout.

Native Electron behavior on Windows/Linux, OS text scaling and packaged
application flows are not exercised by this macOS Chromium fixture. CI retains
Windows/macOS/Linux coverage; no OS-specific code was added.
