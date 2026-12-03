# Orca → OpenScene desktop design map

The user requested detailed token extraction, new OpenScene color values, font family, type hierarchy and text colors. This is an implementation reference, not a claim that unrelated Orca features are implemented.

## Reference inventory

`orca-design-tokens.json` inventories **884 unique static custom properties / 1,847 declarations from 14 installed Orca desktop renderer stylesheets**. Each record retains its stylesheet path, SHA-256, selector, enclosing at-rules, declaration order and value. Conditional P3/sRGB alternatives remain distinct. Reproduce with `npm run theme:extract-orca -- /Applications/Orca.app/Contents/Resources/app.asar`. No user account settings, credentials, projects, media, JavaScript implementation, or mobile-web bundle are read. `--tw-*` utility mechanics are excluded.

The full reference includes app semantic tokens, CSS color ramps, chat surfaces, sidebar/tab states, native pane chrome, notices, status/diff colors, typography, spacing/radii, shadows and third-party editor/math styles. Reference-only terminal/git, plugin security, KaTeX/Monaco internals and dormant pairing-page scopes do not create new OpenScene product surfaces. Their declarations stay in the inventory; active UI uses the mapped desktop roles below.

## Foundation and component roles

| Orca reference role | OpenScene role | Active consumers |
| --- | --- | --- |
| `--background`, `--editor-surface`, `--card`, `--popover` | background, canvas, card, popover | window, editor workspace, node panels, dialogs/menus |
| `--sidebar`, `--worktree-sidebar` | sidebar | project/file sidebar and settings navigation |
| `--sidebar-accent`, `--worktree-sidebar-accent` | selection | navigation, resource tabs and hover/selection states |
| `--primary`, `--primary-foreground` | primary pair | primary actions and playback controls |
| `--foreground`, `--muted-foreground`, chat strong/faint foregrounds | foreground, muted-foreground, text-weaker | main copy, secondary labels, metadata/placeholders |
| `--border`, `--input`, floating/menu border defaults | border, border-strong, control-border, menu-border | quiet separators, input/button outlines, floating surfaces |
| `--ring`, sidebar ring, `--chat-focus-ring` | ring | visible keyboard focus and field focus |
| tab bar/active/inactive/contrast roles | tab-bar, tab-active, tab-inactive, tab foreground pair | top project tabs and workspace modes |
| floating/dialog surfaces and menu separator | popover, dialog-surface, menu-surface, menu-separator | dialogs, settings, contextual actions |
| split-divider / hover roles | border, ring | workspace splitters |
| notice surface/border/shadow/muted roles | notice roles → popover, border-strong, shadow-panel, muted | existing status cards/alerts through shared UI tokens |
| chat canvas/pane/sheet | chat-canvas/pane/sheet | conversation, panel backgrounds |
| chat user surface / border | chat-user-surface/border | user messages |
| chat composer surface / border | chat-composer-surface/border | prompt card and input |
| chat foreground / strong / faint | chat foreground roles | assistant copy, labels and hints |
| chat code / inline-code surface, foreground, border | chat code roles | code blocks and inline snippets |
| chat link / selection surface | chat-link, link, chat-selection-* | links and native text selection |
| callout, question, working, unread, workspace statuses | success, warning, destructive, info | job/status/approval badges and error feedback |
| diff and annotation roles | diff-added/removed, warning | existing editing review/status language |
| app graph lane distinction | track-video/audio/caption/node | timeline and node semantic colors via shared aliases |
| floating/notice shadow | shadow-panel/editorial/control/inset-rule | subtle elevation without decorative glow |

Orca's neutral dark reference uses background `#0a0a0a`, card `#171717`, secondary `#262626`, foreground `#f0f0f0`, primary `#e5e5e5`, muted foreground `#acacac`, border `#ffffff12`, input outline `#ffffff26`. OpenScene retains that role separation while authoring its own complete palettes, including fully opaque panel/border values and deliberately stronger readable secondary/faint text.

## Color authority

`src/renderer/styles/theme-palettes.json` is the authored source. `npm run theme:generate` produces `theme-palettes.css`; `theme.ts` derives settings swatches from that same JSON. `npm run theme:check` refuses stale generated CSS. `design-roles.css` supplies semantic role aliases; `ui-tokens.css` connects existing shared UI primitives. Old preset overrides were removed.

| Saved ID (unchanged) | Visible theme | Direction |
| --- | --- | --- |
| `obsidian-pro` | Graphite | neutral graphite default, restrained bright primary actions |
| `dark-zinc` | Neutral | achromatic Orca-inspired surfaces |
| `daylight-glass` | Sand | warm paper / muted brown accents |
| `midnight-neon` | Dusk | slate / blue-gray accents |

Each includes light/dark surfaces, text tiers, control borders, focus, selection, semantic statuses, media/track roles and shadows. Theme preference and persisted IDs remain unchanged. The Program Monitor's media surface stays neutral; video pixels and authored subtitle fonts are not recolored.

## Typography and dimensions

The exact installed **Geist variable WOFF2** is bundled locally and unmodified; its SHA-256 is recorded below. Upstream: https://github.com/vercel/geist-font. License is included at `public/third-party/Geist-OFL.txt` and packaged under the root public directory. No web-font requests occur at runtime.

Orca source stack: `Geist`, Apple system, BlinkMacSystemFont, Segoe UI, sans-serif. OpenScene adds explicit Apple SD Gothic Neo / Malgun Gothic / Noto Sans CJK KR fallbacks for readable Korean on supported desktop OSes. Its mono stack follows Orca: SF Mono, SFMono-Regular, ui-monospace, Cascadia Code, Menlo, Consolas, Liberation Mono. `font-size-adjust: from-font` is scoped to UI text containers; authored preview captions retain their own metrics.

| Role | Size at a 16px root | Weight | Line height |
| --- | --- | --- | --- |
| Workspace heading | 24px / 1.5rem | 600 | 1.375 |
| Panel heading (Orca text-lg) | 18px / 1.125rem | 600 | 1.375 |
| Section heading (text-base) | 16px / 1rem | 600 | 1.375 |
| Reading/chat body (text-sm) | 14px / .875rem | 400 | 1.625 for chat / 1.5 otherwise |
| Dense desktop controls | 13px / .8125rem | 500 | 1–1.45 |
| Description/caption (text-xs) | 12px / .75rem | 400–500 | 1.5 |
| Timecode/tiny metadata | 11px / .6875rem | 400–500 | 1.5, mono/tabular digits where applicable |

Weights 400/500/600/700, leading 1.25/1.375/1.5/1.625 and tracking -.025em/0/.025em come from Orca's token scale; body tracking .01em follows its body rule. Font sizes use rem so browser text-size preferences remain meaningful. Spacing follows the 4px grid. Controls remain 28/32px, preserving the current titlebar sizing contract. Radii are 4/6/8/10px with a 12px dialog role. Font family and weight support do not add new subtitle font choices.

## Verification

`npm run verify:theme` checks production source styles; `electron scripts/verify-renderer-palette.cjs --built` checks the actual built stylesheet (inactive analysis-surface checks are source-only). Both verify all saved preset IDs × light/dark × Windows/macOS/Linux style selectors × normal/hover/active states. Text tiers require ≥4.5:1 contrast across every major surface; focus requires ≥3:1. The real Geist face must load, with body size/hierarchy and required semantic roles present. These are renderer/platform-style checks, not Windows/Linux device execution.

The hidden preview renderer uses only sample text and production CSS, never live user media/projects or model providers. Native OS menu styling remains OS-controlled; the app already synchronizes caption-button mode through its existing narrow bridge.
206f01ed08e05c98a51daa7472331c3c71bbb8c1f9d55ea8c70074f3c528a706  src/renderer/assets/fonts/Geist-Variable.woff2

## Permission and completion cards

Approval, generic status, tool results and requested-shorts cards share task-card surface, border, title/body/meta and badge roles. Requested-shorts cards use a heading, state icon/badge, separate candidate/result metadata, supporting copy and optional native action footer. Stage and counts come from the existing job parser; completed edit-tab results keep their existing no-review-button behavior. Permission cards retain every approval/deny/always callback and detailed request disclosure. Narrow desktop containers wrap actions without introducing mobile implementation. Generic status cards add decorative state icons while retaining their live status semantics.
