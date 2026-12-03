# Orca shell and provider usage implementation plan

**Goal:** Follow the supplied Orca screenshot for header regions, bottom-left settings and a full-width provider usage footer.
**Architecture:** Reuse ApplicationMenuBar and EditorToolRail instead of duplicate controls. A main-only read service exposes credential-free usage DTOs through narrow IPC. Codex quota windows are distinct from latest-request token counts for other providers. Provider/account changes invalidate outstanding reads. Unknown usage remains unknown; no model is selected automatically.
**Tech stack:** Existing Electron, React, TypeScript and semantic CSS roles.

- [x] Add tested quota parser/service, fixed-origin authenticated GET, bounded timeout, safe errors and no account cache across changes.
- [x] Expose main session's latest reported request usage with explicit transport keys; do not sum conversation context snapshots.
- [x] Add typed usage IPC and narrow preload method, reject payloads.
- [x] Replace icon/menu pair with OpenScene menu label; reuse tool rail in right header; move settings to sidebar footer.
- [x] Add bounded bottom status strip, native meters for known quotas, reset timestamps and explicit unknown/latest-request labels; cancel stale UI reads on account changes.
- [x] Verify typecheck, tests, build, palette and titlebar geometry; inspect real app and request independent code/spec review.

Stacked on local #633 (origin push403 previously established). User's explicit screenshot and continuation requests provide layout scope; implementation choices above are local engineering calls. API quotas are not inferred from context limits. No Claude CLI auth or terminal adapter is added from incidental text in the reference screenshot.

User correction: Settings shows only its settings navigation; hide the global project sidebar and its toggle on Settings to avoid two sidebars. Preserve the settings back-to-editor action.

Validation: root typecheck/build pass; 263 test files / 1,531 tests pass, four existing optional tests skipped. Built palette checks: 6,192. Updated production-CSS fixture: 216 desktop width/platform/sidebar/dock cases including 150-provider overflow and header tool height. Read-only independent specification/code review found no remaining blockers after generation, translation and header-height fixes. Native macOS app queried live Codex 7-day usage (5%) and reset time, and Settings accessibility tree contains only settings-category navigation (no project sidebar/toggle). Native Windows/Linux titlebar overlays remain unverified.

Quota reference: OpenAI's backend client fixed ChatGPT usage path, https://github.com/openai/codex/blob/main/codex-rs/backend-client/src/client/rate_limit_resets.rs . Read-only GET only; unsupported/errors never become zero quota. Recent request observations cover Edit Agent and AutoClip model factory calls during this process, not all account activity. API-key account caps are not exposed by this feature. Generation invalidation on credential/account changes prevents stale observations.
