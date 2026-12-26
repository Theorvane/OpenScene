# Signal Orange desktop theme

The canonical Theorvane Design System v1.0.0 is vendored unchanged in `src/renderer/styles/theorvane-tokens.json`. `npm run theme:generate` emits its semantic colors as `--tv-*` properties, maps the default persisted `obsidian-pro` preset to Obsidian surfaces, and preserves other saved presets. Appearance previews read the same canonical source.

OpenScene uses CSS rather than Tailwind. Shared `--os-*` roles map Signal Orange to the Send CTA, hover, focus, selected clips/nodes, timeline playhead and active tools. Light actions use the contrast-safe primary with white text; dark actions use dark ink. Active tools use the soft accent pair. Existing green, amber, red and media track semantics remain unchanged, as do shorts prompt and approval gates. Typography, spacing and geometry retain the desktop design system.

The light Sand and Dusk node-canvas scroll surfaces use the canonical contrast-safe accent for their keyboard focus ring. This scoped override preserves the other focus roles and the existing 2px inset outline. Electron palette verification checks the actual focused outline against the composited scroll/canvas surface; `scripts/preview-canvas-focus.cjs` captures all presets in both modes from built CSS.

Run `npm run theme:check`, `npm run typecheck`, `npm test`, `npm run build` and `npm run verify:theme` after theme changes. `scripts/preview-desktop-design.cjs` produces static desktop review fixtures from built production CSS; these are not live project screenshots. Native Windows and Linux rendering needs verification on those systems.
