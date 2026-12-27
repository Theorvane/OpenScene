# Signal Magenta v2.0.0 icon verification

Owner decision: Orchestrator item 1806. GitHub #718 / [Linear THE-266](https://linear.app/theorvane/issue/THE-266/recolor-openscene-open-slate-icons-to-signal-magenta-v200). Base: `a1ecb9617abbb57b93a6e4ddd319784327202902`, latest `origin/dev` at branch creation after merged Open Slate PR #717. This is an icon-only lane; application version remains 0.12.0, held.

## Shape, color and hashes

[integrity.json](integrity.json) records original/current SHA-256 for every canonical SVG, PNG dimensions and alpha measurements, and verified hashes for all 24 destinations. Each current SVG was compared directly against `git show <base>:<path>` after replacing only `#FF6A4D` → `#FF4D94` and `#F24E32` → `#EA1C6F`. All ten comparisons pass; both monochrome SVGs remain byte-identical. The stacked lockup retains its dark tile and therefore uses the dark magenta accent. Original manifest and file hashes remain in `manifest.json.recolor`, with accent-neutral SVG hashes checked by the asset contract test. No stroke, path, viewBox, tile, rim, ink, wordmark or clear-space change is included.

The five existing PNGs were regenerated directly from their canonical SVGs using `npx electron scripts/regenerate-open-slate.cjs`, then copied through the existing asset map. This adds a repeatable rasterization command using the existing Electron dependency. It does not recolor existing raster pixels. A second run produced byte-identical PNGs and manifest. Sizes remain 16, 32, 180, 192 and 512px. Favicon/tile PNGs retain transparent corners and alpha range 0–255; the Apple touch variant remains full-bleed, square, rim-free and completely opaque. Encoding is RGBA, including opaque alpha for the Apple touch image. Rasterizer version is recorded in the manifest and integrity evidence. Antialiasing/PNG encoding can differ from the original supplied kit's rasterizer; the SVG geometry is exactly preserved.

## Visual evidence and consumers

- [Size matrix](size-matrix.png), with [loaded-image measurements](size-matrix-state.json): actual Orca browser rendering at device scale 1, 1200 CSS px wide, each canonical mark/tile/favicon at 16, 32 and 128 CSS px on white and obsidian backgrounds, plus README lockup and regenerated rasters. Opposite-background variants are intentionally included for inspection; invisible white/black ink on a matching background is expected. Application minimum-size guidance remains unchanged.
- [Light header](header-light-980.png) and [dark header](header-dark-980.png): actual React AppShell test markup at 980×680 with production shell styles and the foundation palettes/roles imported by `main.tsx`, using the macOS caption inset. These are sanitized browser shell fixtures, not a live Electron project or native window capture.
- [Platform CSS measurements](platform-css.json): light/dark, macOS/Windows/Linux branches, one loaded 24px header asset and no horizontal document overflow. These verify CSS branches on this Mac, not native Windows/Linux runtime behavior.

Existing consumers need no source changes: `ApplicationMenuBar.tsx` imports both canonical marks; README `<picture>` references both canonical outlined lockups; `index.html` references SVG and 16/32px PNG favicons plus the 180px touch icon; `src/main/index.ts` resolves `resources/icon.png`; all three electron-builder platform entries use `build/icon.png`. Source/destination hashes cover all aliases, including the 512px app/window icons and public favicon files. Built output aliases are checked separately after the ordinary development build.

## Verification and limits

- `npm run typecheck`: passed.
- `npm run build`: passed, including the existing Windows package-resource contract; no installer/package was produced.
- Affected tests (`openSlateBrand`, `desktopNavigation`, `rendererTheme`, `windowsPackageResources`): 4 files, 96 tests passed.
- Final ordinary `npm test`: 321 AppleDouble sidecar suites failed parsing; all 317 real files passed, 4 skipped; all 1871 real tests passed, 12 skipped. The repository discovery configuration is unchanged.
- Full `npm test -- --exclude '**/._*' --maxWorkers=2 --testTimeout=15000`: **317 files passed, 4 skipped; 1871 tests passed, 12 skipped**. The extra two passing tests cover SVG equivalence/monochrome bytes and PNG dimensions/alpha encoding. See [validation.json](validation.json).
- [PR #715 overlap evidence](overlap.json): no shared changed paths; no renderer source or styles change in this lane.

The NAS mount creates AppleDouble `._*` sidecars that Vitest discovers as tests. Orca's initial pnpm setup was stopped after it stalled here, and `node_modules` was linked to the existing local dependency cache installed from the unchanged npm lockfile. Both submodules finished at their repository-pinned commits; generated metadata sidecars were removed from the newly cloned FFmpeg tool directory before the final passing checks. Earlier runs encountered incomplete tool checkouts/metadata; the full filtered suite above is the final meaningful run. No dependency, lockfile, theme token, renderer stylesheet, platform branch or release configuration is changed by this patch.

The existing CI workflow exercises typecheck, tests and build on macOS, Windows and Linux. Native ICNS/ICO conversion, packaged application icons, Finder/Dock, Windows taskbar and Linux desktop integration require native packaging and remain unverified in this lane. No approval, merge, tag, package, release or deployment was performed; PM arranges the independent COMMENT review against the exact PR head.
