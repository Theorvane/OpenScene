# Open Slate adoption evidence

Baseline: `542040c286b5999d6a69e0998a8eae9038d8b9a8` (`origin/dev`, fetched 2026-12-27). GitHub #716 / Linear THE-262.

- [Source/destination SHA-256 evidence](../716-open-slate-hashes.md): all 15 canonical SVG/PNG files and 24 destination entries match the supplied manifest; manifest itself copied byte-identically.
- [PR #715 changed-path comparison](../716-open-slate-overlap.md): patches are disjoint.
- [Light/dark size matrix](size-matrix.png): actual Orca browser render, 1200 CSS px wide at device scale 1, with supplied assets at 16, 32 and 128 CSS px on white and obsidian backgrounds. Both mono variants follow background naming. All images loaded. This asset inspection deliberately includes sizes below recommended mark/tile minimums; application usage retains the dedicated favicon at 16/32px, 512px desktop tile and 120px horizontal header lockup.

The original assets were also checked for XML parsing (10 SVGs) and exact PNG dimensions (5 PNGs). The size matrix is a static asset inspection, not an Electron application screenshot.

Desktop icon entry points in electron-builder.yml cover macOS, Windows and Linux; main process window-icon resolution is unchanged. Native bundle conversion, Finder/Dock, Windows taskbar and Linux desktop integration require packaging on their platforms and are not verified by this ordinary development build. No package, release, version bump, tag or deployment is authorized by this change. Version 0.12.0 stays held.
