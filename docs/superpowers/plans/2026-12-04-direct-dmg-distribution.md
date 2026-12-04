# Direct DMG Distribution Implementation Plan

Goal: publish0.11.0 as signed, hardened but unnotarized macOS DMG downloads per explicit owner decision after Apple agreement403.

Architecture: electron-builder keeps both architectures and dmg+zip targets; notarize=false. The workflow still requires valid Developer ID signature and hardened runtime, but no stapler/spctl acceptance. Windows/Linux, native ownership/package gates, updater formats and version are unchanged. No Apple notarization credentials are passed to packaging.

- [ ] Update release contract tests first and observe failure; execute the actual macOS verification shell against owned inert signature fixtures on POSIX to prove valid signed/hardened passes, invalid signature/non-Developer-ID/non-hardened fails. Windows retains parsed config/workflow contracts and native tests.
- [ ] Change config, workflow and0.11 notes together; disclose unnotarized DMGs, conditional per-app opening guidance linked to current Apple support, no Gatekeeper success or automatic-update claim. Keep all existing source/editing compatibility identifiers.
- [ ] Run root typecheck/tests/build, review diff, commit; try authorized push without changing credential scope. If workflow push rejected, retain local backup commit and supply exact patch to capable connector/coordinator. No npm runtime mutation of workflow gates.
- [ ] Obtain independent changed-distribution review and fresh3OS/native/package CI before dev squash, then separate reviewed merge-only dev-to-main promotion. Retain0.11.0 while no tag exists.
- [ ] Follow normal release trigger; verify actual Developer ID/hardened gates, public complete16assets/hash/update metadata/alias/ref association. Installed-app opening, nativeARM64 and liveCLI/auth remain unverified.

Separate owner README-chat screenshot request uses its own issue/branch/PR and must be integrated before final promotion when feasible.
