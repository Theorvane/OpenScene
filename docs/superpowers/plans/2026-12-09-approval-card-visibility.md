# Approval Card Visibility Fix

**Goal:** Hide a settled approval while the resumed turn runs, including automatic transcription calls and gaps between progress events.

**Cause:** The controller deliberately keeps the pending proposal and its authority scope until the resumed IPC request settles. The panel previously checked only `!activity`, so progress gaps revealed the stale proposal while `isBusy` remained true.

**Implementation:** Add `!isBusy` to the card visibility condition. Preserve controller state, scoped grants, queue/cancellation guards and failed-response retry. A genuine new pending approval is visible when the resumed request settles. No permission or native/platform behavior changes.

**Plan:** Reproduce a clicked approval followed by five tool/progress-gap cycles in the real Panel renderer test; verify the card stays absent and work entries remain. Verify a new export approval still appears. Run root typecheck/tests/build and independent specification/standards reviews, then a stacked PR on #678. Shared UI accessibility guidance applies; no layout/style change.
