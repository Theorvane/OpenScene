# Account usage correction

User requests one account-based Codex/Codex CLI usage display and missing Claude usage. This is a focused correction of the existing collector/status bar, not a new auth or inference flow.

Keep quota percentages separate from request token counts. Hash verified Codex account IDs in main and group only equal opaque keys. Different or unknown identities stay separate. Prefer app quota when available, otherwise the same account's CLI quota; never sum percentages. Existing API billing rows remain separate. Use a pure shared row builder for UI and tests.

Claude Code has no collector today. Read only its existing local OAuth credential (macOS Keychain, Windows/Linux config file; explicit config directory respected), call fixed Anthropic OAuth usage endpoint with timeout/no redirects/size bounds, normalize five_hour/seven_day windows, and revalidate credentials after fetching. Do not refresh/write credentials, run inference, change CLI settings/hooks or expose tokens/paths/account IDs. Unavailable/expired/auth/unsupported outcomes remain empty quotas with a recoverable explanation, never fabricated zero. Cache reads briefly to avoid repeated metadata polling.

Alternatives considered: hiding CLI Codex unconditionally can hide a different account; summing percentages double-counts one shared limit. Reading Claude transcript tokens cannot establish its subscription quota. Account identity matching and actual bounded read-only quota data are the applicable approach.

Validation: offline synthetic auth files/Keychain adapter/HTTP only, same/different/unknown account grouping, Claude missing/malformed/expired credentials and provider errors, stale credential changes, bounds and cancellation, DOM meters and root typecheck/tests/build. No real credentials or paid service calls in tests. Windows/macOS/Linux share contracts; OS credential-store behavior and live provider access must be reported unverified unless exercised.
