# Desktop palette audit

The active desktop surfaces were checked against the document theme: project
library, project/media sidebars, settings, agent chat, provider dialogs, timeline,
Program Monitor, inspectors, node Canvas, media analysis, shorts review/export,
and shared dialogs/menus/inputs. Direct base palette references are valid when
they describe the intended surface; they were not mechanically rewritten.

Corrections:

- Project entry accents and identity markers now use theme accent roles.
- Export frame metadata and analysis foreground used undefined variable names;
  they now resolve to shared muted/primary foreground roles.
- Analysis selectors and table separators use the shared input/border palette.
- Shorts export errors use the destructive role; preview placeholders use the
  media foreground and crop viewport uses the media surface.
- Typography preset backgrounds/labels use media preview roles instead of a
  separate fixed blue/gray palette. Authored title colors remain untouched.
- Workbench menus and inspector category elevation use shared shadow roles.
- Locked timeline patterns derive their ink from the current foreground.
- Selected shared navigation, project cards and asset tiles retain selected
  colors during hover/active feedback instead of falling back to ordinary hover.

Deliberate exceptions:

- Program Monitor and rendered media, caption styles, effect-preview artwork,
  framing guides and thumbnail/filmstrip overlays have media/color semantics.
- Source-track categorization and waveforms are data visualizations.
- Legacy production/generation board styles that remain unmounted are outside
  this historical audit's scope; it did not restore or verify those dormant
  styles and does not describe the currently active generation and publishing
  surfaces.
- Runtime sizing variables and Radix-provided variables are not palette tokens.

Verification: `npm run verify:theme` opens a hidden Electron renderer with the
production styles and representative screen selectors, then compares computed
values against their semantic roles. It checks four presets, light/dark modes,
Windows/macOS/Linux platform selectors, and normal/hover/active states. This is
1,152 checks, including forced pointer states via Chromium DevTools. It does not
open user projects or install tools. Linux without a display needs Xvfb.

Root typecheck, Vitest and production build remain required. Native window
appearance and every populated project/media combination are not established by
this CSS probe; native Windows/Linux behavior is not exercised on a macOS host.
