# Open Slate adoption evidence

Baseline: `542040c286b5999d6a69e0998a8eae9038d8b9a8` (`origin/dev`, fetched 2026-12-27). GitHub #716 / Linear THE-262.

- [Source/destination SHA-256 evidence](../716-open-slate-hashes.md): all 15 canonical SVG/PNG files and 24 destination entries match the supplied manifest; manifest itself copied byte-identically.
- [PR #715 changed-path comparison](../716-open-slate-overlap.md): patches are disjoint.
- [Light/dark size matrix](size-matrix.png): actual Orca browser render, 1200 CSS px wide at device scale 1, with supplied assets at 16, 32 and 128 CSS px on white and obsidian backgrounds. Both mono variants follow background naming. All images loaded. This asset inspection deliberately includes sizes below recommended mark/tile minimums; application usage retains the dedicated favicon at 16/32px, 512px desktop tile and 24px header mark (the README uses the full outlined lockup).

The original assets were also checked for XML parsing (10 SVGs) and exact PNG dimensions (5 PNGs). The size matrix is a static asset inspection, not an Electron application screenshot.

Desktop icon entry points in electron-builder.yml cover macOS, Windows and Linux; main process window-icon resolution is unchanged. Native bundle conversion, Finder/Dock, Windows taskbar and Linux desktop integration require packaging on their platforms and are not verified by this ordinary development build. No package, release, version bump, tag or deployment is authorized by this change. Version 0.12.0 stays held.

## Header and validation results

[Light header](header-light-980.png) and [dark header](header-dark-980.png) render the actual React AppShell markup from its existing test fixture, with production styles, at 980×680 and device scale 1. These are sanitized shell fixtures, not captures of a live Electron project. The header uses a canonical 24px mark: a 120px lockup displaced the first tab past the sidebar edge under the macOS caption inset, so the mark preserves the existing layout without editing shared header CSS. The first tab and sidebar edge both measure x=212px. Both themes and all three platform CSS branches show exactly one 24px asset and no horizontal overflow. Hover styles remain active; a disabled fixture uses the shared 0.45 opacity and not-allowed cursor. Menu keyboard focus restoration and accessible naming pass the renderer tests; native OS focus rendering is unverified.

Fresh local checks on 2026-12-27:

- `npm run typecheck`: passed.
- `npm run build`: passed, including the existing postbuild Windows package-resource contract; no package was produced. Built favicon files retain the approved hashes and use relative URLs.
- Affected tests: 5 files / 97 tests passed (`openSlateBrand`, `desktopNavigation`, `rendererTheme`, `rendererContentSecurityPolicy`, `windowsPackageResources`).
- Ordinary `npm test`: failed because the NAS mount exposes 321 AppleDouble metadata files as test files; an additional five timing-related accessibility failures disappeared with lower concurrency.
- Final `npm test -- --exclude '**/._*' --maxWorkers=2 --testTimeout=15000`: **317 files passed, 4 skipped; 1869 tests passed, 12 skipped**. Earlier pinned-tool failures were resolved after both submodule checkouts completed and generated AppleDouble sidecars were removed from the newly cloned Python-tool directory. The repository test configuration is unchanged.

Local dependencies were installed with the unchanged npm lockfile on local disk and connected through ignored `node_modules`, after Orca setup on the mounted filesystem proved too slow. Both submodules are now at their repository-pinned revisions. The AppleDouble test discovery behavior and slower I/O remain local mount limitations. Full clean-checkout validation also runs in the existing macOS/Windows/Linux CI jobs; check the draft PR for exact-head results. Native packaged icon conversion and OS shell display remain outside this lane.
