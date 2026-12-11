# Agent reply choices implementation plan

**Goal:** Show selectable, model-authored replies when the agent asks the user to choose an editing direction.

**Design:** A final assistant response may append one `openscene-choices` JSON fence containing 2–4 `{label, message}` text options. A pure bounded shared parser recognizes only this terminal contract; user/tool text never creates actions. Store the original transcript text unchanged so existing history/IPC contracts and installed CLI transports continue to work. No natural-language guesses, fixed Style Cut choices, or invented highlight duration.

**Interaction:** Render shared native Button controls under the latest assistant reply. A click submits the option message through existing `sendMessage`; preserve all project save, provider, queue and edit approval behavior. Disable choices during work/cancellation/approval, without a model, while a draft or queue exists, and after the turn is superseded. Prevent duplicate activation while submission settles. Keep the normal text composer available.

**Architecture:** `src/shared/agentChatChoices.ts` owns parsing and the prompt contract; `agentChatGraph.ts` supplies that contract to all supported models. Message view renders clean text and choices, panel supplies current-turn eligibility and existing send callback. Feature CSS uses existing semantic tokens and shared controls.

**Approach:** A validated assistant contract preserves provider/CLI and persistence compatibility. Heuristic extraction of arbitrary prose would guess user intent, and a new editing tool/approval bypass is unnecessary for a text reply.

- [x] Write failing contract tests for valid Korean choices, malformed/oversized/duplicate/embedded blocks and ordinary text.
- [x] Implement bounded parser and shared model instructions; verify composed prompt wiring.
- [x] Write failing renderer tests for reply selection, duplicate/disabled/stale/draft guards and normal Markdown.
- [x] Implement shared themed controls and existing-send wiring; preserve history and approval boundaries.
- [x] Run focused tests, root typecheck/tests/build and verify light/dark wrapping/focus with an offline fixture. Do not call a live model or mutate user projects.
- [x] Review final delta, push issue branch and create PR with fresh validation and platform limits. Do not touch external/opencut or unrelated branches.

## Verification

- Initial red: new parser module missing and the actual renderer had no reply buttons. New UI tests failed before implementation.
- Focused graph/panel/renderer/parser/theme suite: 105 tests passed before the history round-trip regression was added.
- Final root typecheck and production build passed. Root suite after review correction: 1,660 passed, 12 existing skips (284 files passed, 4 skipped).
- Real message/shared Button markup with production CSS in an isolated Electron window: six light/dark combinations at 320/420/900px fit without overflow and retain native focusability. Light/dark screenshots inspected. Hidden-window checks do not establish visible OS keyboard focus or assistive technology behavior; shared native Button focus styles are retained.
- No live model/provider request, user-project edit or runtime installation was performed. Native Windows/Linux visual behavior and real model adherence to the response format remain unverified locally; CI is required for platform checks. Existing plain-text assistant questions are preserved and are not guessed into choices retroactively.
- Independent standards and specification reviews both identified indented list examples being treated as top-level actions. A new regression failed before correction; the action contract now requires a column-zero opening fence. Ordinary indented/nested Markdown examples stay unchanged. No approval bypass was identified.
- Both independent axes re-reviewed the correction and found no remaining actionable blocker. Choice labels and submitted reply text are model-authored; instructions cannot guarantee semantic alignment, and clicking is not treated as tool approval. PR: https://github.com/Theorvane/OpenScene/pull/672. Platform CI must be assessed separately from local checks.
