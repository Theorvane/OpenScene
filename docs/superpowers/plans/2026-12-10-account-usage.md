# Account usage fix plan

1. Reproduce duplicate rows and absent Claude quota collection with offline tests.
2. Add main-only bounded credential/usage reader, opaque account identities and stale-result checks. Preserve existing CLI request cleanup.
3. Extract account row grouping shared rule and use it in status bar; keep different/unknown accounts and API billing separate.
4. Verify focused regressions and root typecheck/tests/build; independent spec/standards review; commit/push as sjungwon03 with stacked PR and restart owned dev app.
