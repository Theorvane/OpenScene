# Child Edit Follow-up Plan

**Goal:** Continue requested title/timeline changes on a saved child edit from the current parent chat.

**Cause:** createProjectEdit required its target ID to exactly equal the active project ID. Creating a highlight returns a different, valid saved child ID, so explicit follow-up requests were rejected.

**Architecture:** Inject a main-owned saved-ancestry predicate into the graph. ProjectStore supplies typed saved metadata; require the active project to exist and every target/parent ID and root to agree along a bounded, cycle-free chain reaching the active edit. Missing, corrupt, unrelated, ancestor and sibling projects fail closed. Names and transcript/renderer claims confer no authority. Brand-default writes remain active-only. Different target IDs retain separate approval; no permission grant expansion or automatic navigation.

**Plan:** Reproduce rejected child follow-up, implement metadata verification and production wiring, update model/tool instructions, verify a real inert stored 5m12 cut plus five titles through graph/tools/store while preserving source/highlight, then root typecheck/tests/build and independent spec/code/security review. Stack on #680.

**Limits:** Existing non-destructive version semantics remain: the title pass creates another editable child, leaving its source highlight intact. No user project or real media/provider invocation is performed during tests. The static source guard explains the observed error; the user's exact failed call arguments were not supplied.
