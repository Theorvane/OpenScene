# Open Slate provenance

Owner-selected final OpenScene kit: oscld-2, Orchestrator item 1802 / adoption item 1804. Received from `openscene-logos-final/oscld-2-open-slate` on 2026-12-27. The 10 SVGs, 5 PNGs and manifest are copied without modification. `asset-map.json` maps every adopted destination to its original filename and SHA-256; `manifest.json` retains geometry, palette, source-family, licensing and legal notes. The supplied showcase HTML is not shipped as application UI.

Names describe the **background**: `mono-dark` is white ink for dark backgrounds; `mono-light` is black ink for light backgrounds. The color marks and lockups follow the same background convention. Do not recolor, redraw or apply CSS filters to canonical assets. Use the dedicated favicon at 16/32px, marks from 24px, tile icons from 48px and horizontal lockups from 120px.

The outlined wordmarks derive from Inter 4.001, weight 600, optical size 32, under SIL OFL 1.1. No font is loaded at runtime. `Inter-OFL.txt` was retained from https://raw.githubusercontent.com/google/fonts/main/ofl/inter/OFL.txt because the supplied kit declared the license but did not include its text. The owner supplied the logo assets; the manifest does not establish trademark clearance.

`build/icon.png` and `resources/icon.png` are byte-identical copies of `icon-512.png`, used by the existing macOS/Windows/Linux builder and window-icon paths. Existing unused 128/256px legacy rasters remain for compatibility; active UI and README no longer use them. Native ICNS/ICO conversion is deferred to the existing packaging pipeline and was not run for this adoption.
