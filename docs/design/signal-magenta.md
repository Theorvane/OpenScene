# Desktop appearance and Signal Magenta / Pink

Open **Settings → Appearance** and choose a theme family, then **Light**, **Dark** or **System**. System follows the operating system's appearance. The selected family applies to the workspace; it does not recolor imported media or user-authored titles.

The seven-family switcher uses `THEMES` and `applyTheme` from the pinned **Theorvane Design System v2.4.0** package. The default is **Theorvane**, the calm-flat Signal Magenta / Pink family. Catppuccin, Tokyo Night, Nord, GitHub, Gruvbox and Solarized offer alternative surfaces and accents. Existing saved legacy presets retain their appearance until a family is selected; persisted compatibility keys are unchanged.

OpenScene maps the package's theme roles into its shared `--os-*` controls. The renderer uses CSS rather than Tailwind. The vendored v2.0.0 `theorvane-tokens.json` and generated palette files remain part of the legacy preset path; they are not the source of the seven-family catalog. Keep palette previews synchronized with their respective source when changing themes.

The [Open Slate brand kit](../../resources/brand/open-slate/README.md) supplies the app mark and light/dark wordmarks. Its approved Signal Magenta recolor is independent of a workspace family's action accent. The screenshots below show the actual mark in the app title bar.

## Applied theme gallery

These are native macOS Electron development-build screenshots of the merged seven-theme app, not HTML mockups. They show the same Appearance screen with an isolated empty profile and no connected account usage. Each image links to its original 1220 × 820 pixels. The README uses the default family; this gallery also shows one representative mode from every alternative family. All seven support both light and dark modes.

### Theorvane — Light

[![Theorvane light: neutral white settings surfaces, magenta Light action and selected Theorvane card](../assets/screenshots/themes/theorvane-light.png)](../assets/screenshots/themes/theorvane-light.png)

### Theorvane — Dark

[![Theorvane dark: charcoal settings surfaces with pink selection and action accents](../assets/screenshots/themes/theorvane-dark.png)](../assets/screenshots/themes/theorvane-dark.png)

### Catppuccin — Mocha dark

[![Catppuccin dark applied to OpenScene, with pastel lavender controls and the selected Catppuccin card](../assets/screenshots/themes/catppuccin-dark.png)](../assets/screenshots/themes/catppuccin-dark.png)

### Tokyo Night — Night dark

[![Tokyo Night dark applied to OpenScene, with indigo surfaces and blue controls](../assets/screenshots/themes/tokyo-night-dark.png)](../assets/screenshots/themes/tokyo-night-dark.png)

### Nord — Polar Night dark

[![Nord dark applied to OpenScene, with slate surfaces and frost-colored controls](../assets/screenshots/themes/nord-dark.png)](../assets/screenshots/themes/nord-dark.png)

### GitHub — Light

[![GitHub light applied to OpenScene, with neutral surfaces and blue selection accents](../assets/screenshots/themes/github-light.png)](../assets/screenshots/themes/github-light.png)

### Gruvbox — Light

[![Gruvbox light applied to OpenScene, with warm paper surfaces and orange controls](../assets/screenshots/themes/gruvbox-light.png)](../assets/screenshots/themes/gruvbox-light.png)

### Solarized — Light

[![Solarized light applied to OpenScene, with cream surfaces and blue controls](../assets/screenshots/themes/solarized-light.png)](../assets/screenshots/themes/solarized-light.png)

## Capture and verification

See [capture provenance and privacy checks](../assets/screenshots/themes/README.md) for the source revision, capture method and image hashes. These images document a development build; they do not establish native Windows/Linux rendering or installed distribution behavior.

For theme implementation changes, run `npm run theme:check`, `npm run typecheck`, `npm test`, `npm run build` and `npm run verify:theme`. The native `scripts/verify-theme-families.cjs` checks all fourteen family/mode combinations. It can read host CLI account usage through normal app handlers: use isolated capture handlers before publishing its output. Static desktop fixtures from `scripts/preview-desktop-design.cjs` are separate from native app evidence.
