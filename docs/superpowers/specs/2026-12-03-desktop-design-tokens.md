# Desktop design tokens

User direction: derive the detailed Orca design tokens, create new OpenScene theme values, and apply font family, type hierarchy and text colors throughout the desktop UI. Implementation choices are delegated to this session; keep moving through local implementation and verification.

Inventory static custom properties from every installed Orca desktop renderer stylesheet. Retain file hashes, selectors and enclosing conditions. Exclude framework --tw implementation mechanics; record reference-only scopes without activating unrelated Orca or mobile features. Use the installed Geist variable font with its upstream OFL license and explicit OS Korean fallbacks; code/timecode use the Orca system mono stack.

Architecture: one authored palette JSON supplies eight complete palette variants; generated CSS is the runtime color authority and preset previews derive from the same data. A semantic role stylesheet supplies surfaces, text tiers, controls, chat, tabs, menus, focus, statuses, track colors, shadows and type/spacing/radii. Existing UI aliases bridge to these roles. Remove old preset overrides to avoid competing values. Keep persisted theme and preset IDs unchanged.

Graphite is the default neutral workbench; Neutral, Sand and Dusk provide neutral/warm/cool alternatives in both light and dark modes. Use restrained selection fills and borders. Primary/secondary/faint copy remain readable; keyboard focus and semantic status remain distinguishable. Preserve actual video pixels and authored subtitle font settings. Desktop scope only; no mobile implementation or new product features.

Validation: actual computed styles, type/font loading and contrast across four presets, two modes and three platform styles; rendered fixture previews from production CSS; full root typecheck/tests/build; one independent read-only review. Do not require a live user project or model. Native app validation may be limited by the locked screen. Existing known push403 blocks claiming remote integration.

User refinement: approval/permission, progress, partial-completion and completion cards must use the same Orca-inspired hierarchy. Keep actual job stage, candidate/result counts, approval boundaries and action callbacks unchanged. Preserve readable status icons/text and compact, wrapping native actions.
