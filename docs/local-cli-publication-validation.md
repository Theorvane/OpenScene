# Local CLI publication validation

The owner-supplied commits 56c28b7, 9c46bb7 and 4d6a64a are preserved.

## OpenCode boundary

OpenCode chat, discovery and setup are disabled before subprocess launch. Persisted runtime identifiers remain valid and produce an actionable error. Claude Code and Codex remain available. Antigravity is separately gated before project-context transport/discovery/setup because ambient global/plugin hooks are not isolated; see the CLI project tool connection plan.

On macOS arm64, installed opencode-ai 1.19.6 rejects `auth list --format json --standalone` and lacks the V2 run/API contract. The resolver prefers ~/.local/bin/opencode, so a legacy binary there would shadow the official V2 installer destination ~/.opencode/bin/opencode. No installation or credential was changed.

An isolated temporary official @opencode/cli-darwin-arm64 2.4.4 archive was verified against its npm SHA512 integrity. Its read-only help confirms auth JSON, standalone servers, archived runs, provider/model#variant and the API command; isolated auth-list returned a JSON array without login or model invocation. This confirms syntax, not a safe execution boundary.

Official sources:

- https://opencode.ai/v2/install (installer and platform resolution)
- https://opencode.ai/docs/cli/ (private standalone server)
- https://opencode.ai/docs/cli/providers/ (authentication commands)
- https://opencode.ai/config.json (policy action schema)
- https://opencode.ai/docs/policies/ (policy validation and precedence)

The original mcp.connect/plugin.load policy names are invalid; supported names are mcp.use/plugin.use. These names are corrected in the dormant profile, but global, system and Console policy can override project deny rules. Therefore correcting names or selecting V2 cannot establish the required text-only boundary. OpenCode remains unavailable until an enforceable profile is designed and independently verified, including adversarial ambient configuration. No real provider invocation or login change was performed.

## Descendant cleanup

Tracked detached POSIX groups are now terminated even after their leader exits. Bounded native regressions cover cancellation, timeout and shutdown with a descendant holding inherited stdout/stderr. Tests clean up their own process group in finally and never select unrelated processes. macOS executes these paths locally; Linux executes them in CI.

Windows still uses taskkill /PID /T /F for tracked trees. The parent-exited POSIX regressions are explicitly skipped on Windows: taskkill cannot reliably recover descendants after the parent PID disappears. This remains an outstanding Windows lifecycle gap requiring a job-object supervisor or equivalent native ownership mechanism; passing Windows build/tests does not prove this scenario is fixed.

## Original-head verification

At 4d6a64a, fresh local macOS typecheck, build and 1547 tests passed (4 skipped). All Windows/macOS/Linux desktop matrix jobs passed: https://github.com/Theorvane/OpenScene/actions/runs/47147753717 . This supersedes the prior Windows symlink/license failures for the hosted CI environment; ordinary Windows developer symlink permissions remain environment-dependent. Original 107 targeted Windows passes are owner-supplied evidence, not independently repeated as that exact subset.

Read-only status succeeded for local codex-cli 0.173.0, Claude Code 2.1.334 and Antigravity 1.5.22. Desktop GUI, installer/login flows, paid model responses, distribution packages and native Windows/Linux CLI auth were not exercised.

A retained Windows Job Object must own the process before it can create descendants. Node child_process exposes neither job assignment nor suspended creation, so attaching a PowerShell/CIM PID watcher after spawn still races process creation and PID reuse. A safe implementation needs a native launch supervisor (CreateProcess suspended, AssignProcessToJobObject, kill-on-close, then resume), pipe/exit forwarding, packaged binaries for Windows x64/ARM64, nested-job/error handling and native offline CI fixtures. This is a separate ownership design, not a safe taskkill argument change. Existing Windows behavior is retained and exited PIDs are never passed to taskkill by the correction.

Scope options: keep this PR blocked while adding that supervisor with Windows validation, or defer the new Windows CLI surfaces behind a clear unavailable state and track the supervisor separately. Changing shared installer ownership also affects pre-existing FFmpeg/transcription installation and must not silently disable those flows.

Windows ownership references:

- https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects
- https://learn.microsoft.com/en-us/windows/win32/api/jobapi2/nf-jobapi2-assignprocesstojobobject
- https://nodejs.org/api/child_process.html

## Windows ownership correction (pending native validation and independent review)

The new native supervisor assigns itself to a non-inheritable kill-on-close Job Object before creating any target. Normal descendants inherit that job at creation. This removes both post-spawn assignment races and PID recovery: cancellation/shutdown use the retained supervisor ChildProcess handle. A separate inherited control pipe causes supervisor exit if the app disappears; the actual target receives only an explicit standard-handle list. Target exit status and streams are forwarded, and remaining descendants are killed when the supervisor exits. Job/nested-job/startup failure has no unowned fallback. POSIX group behavior is retained. Windows runtime installers use the same boundary with their existing timeout/output budgets and executable arguments.

Builds use installed Visual Studio C++ Build Tools and static CRT, compile x64 and ARM64, and ship only the two supervisor executables under resources/native/<arch>. Native inert tests cover Unicode argv/stdin/output/status, immediate descendants through cancellation/timeout/shutdown, exited leaders, owner control-pipe disappearance, missing targets and enclosing-job process limits. The existing Windows CI build invokes a named CI-only postbuild script that runs the installed electron-builder with --win --dir --publish never, disables signing discovery/credentials for this validation process and verifies both resources while excluding the test host. Normal non-CI builds retain their documented out/ behavior. macOS skips these Windows-only native fixtures; those skips are not evidence of a Windows fix. Native Windows CI and independent security/specification review are required before this hold can be cleared. Build scripts download no compiler, model or runtime. Full design and source references: docs/superpowers/plans/2026-12-04-windows-process-ownership.md.
