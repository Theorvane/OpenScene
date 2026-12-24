# Project Shared Chat Implementation Plan

**Goal:** One active project conversation/draft/queue across original, parent and child edit tabs; agent follows saved lineage to resolve natural-language edit targets.

**User scope decision:** This supersedes earlier per-edit-chat behavior. Different root projects remain isolated. Explicitly starting another conversation remains possible; legacy conversations remain accessible rather than interleaving their messages.

**Architecture:** Renderer uses the saved root ID as chat/session/draft scope while keeping the current edit as model context. Main verifies roots/parent chains from ProjectStore, records new turns at root, aggregates legacy histories non-destructively and resolves saved family trees for the model plus a read-only discovery tool. Mutation scope permits verified related versions with existing target-specific and exact-call approvals; no renderer or transcript IDs confer authority. Pending turns/approvals survive same-family tab movement and stay isolated across root projects. Models receive saved IDs/labels/parent links and clarify ambiguous targets instead of inventing IDs.

**Plan:**
1. Red tests for shared renderer state/in-flight tab movement, legacy/history root persistence and verified family discovery/targeting.
2. Add typed family contracts and main saved-root/tree resolver; wire graph/tool scope and prompt.
3. Share renderer session/draft/history by root, preserving existing draft keys and legacy conversations.
4. Root typecheck/tests/build, offline end-to-end scripted graph/store checks, independent specification/standards/security review and stacked PR to #682.

**Limits:** No actual user video/provider requests, no implicit operation replay or installer changes. Windows/macOS/Linux share these TypeScript paths; OS execution must be reported separately.

## Implemented behavior and evidence

- Red regressions reproduced lost draft on tab switching, child history missing at root, hidden result actions on sibling tabs, and unrelated root reuse of one main conversation ID.
- Actual React provider/App tests cover shared drafts/transcripts across tabs and remounts, in-flight responses and pending approval after tab movement, one project session list, current-edit request context, and related result actions.
- Saved ProjectStore tests cover canonical root history writes, untouched legacy files, deduplication/deletion, mixed parent/child concurrent ordering and verified parent/sibling tool targets. Existing independent-project write progress checks pass.
- Main rebuilds the tree from saved metadata, not renderer root hints. A conversation binds to the verified root before returning old state; another project cannot reuse it. Target-specific grants and exact-call/spend boundaries remain unchanged. Brand-default writes remain active-only.
- Natural-language resolution is model guidance over verified IDs, not a promise of perfect interpretation. Ambiguous targets ask choices. No real provider or user media invoked; model tests are scripted.
- Modern Web Guidance forms/accessibility guidance applied. Existing controls/tokens retained; no native/installer changes. Windows/Linux execution remains CI/manual evidence.

## Independent review corrections

- Standards review found the busy/cancel/shutdown early guard could return a checkpoint before root validation. Send conflicts and invalid-mode requests now return empty error state; root validation still precedes all normal transcript returns. Red-green tests cover cross-root requests while running, cancelling, shut down and invalid input mode.
- Specification review found restored chats dropped creation tool results needed for “last created edit.” Restoration now keeps only path-free saved output references matching the current verified tree. Raw tool content, unrelated IDs and prior approval decisions are not replayed. Main-created HumanMessage metadata preserves these as historical tool rows, so another restart retains the association. Partial shorts output references retain prior status without claiming the whole job succeeded.
- Corrected root verification on macOS: typecheck, 1,698 tests passed / 12 existing skips, build and diff checks passed. No real provider or user-media operation performed.
