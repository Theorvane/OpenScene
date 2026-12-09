# Agent commentary continuation plan

**Goal:** Intermediate model progress must lead to the next tool/approval or an explicit bounded error, not an idle unfinished edit.

**Cause:** `agentChatGraph` routes all tool-free AI responses to END. OpenAI Responses explicitly marks intermediate commentary versus final answers; the installed LangChain adapter preserves this on content blocks/response output, but graph routing ignores it and saved history strips it. Generated video-frame HumanMessages are also displayed as user input.

**Design:** Read only explicit valid provider phase metadata, preserve it in the optional typed assistant history field, and continue tool-free commentary via the same graph with at most three consecutive commentary responses. Keep final/unknown-phase responses terminal; do not guess intent from language. A continuation reminder is system context, not a fabricated user message. Tools retain the same approval, denial, failure and cancellation paths. Mark internally created frame evidence in main so it remains available to models but is omitted from the human transcript. Existing user text resembling evidence must remain visible.

**Stack:** Base `feat/671-agent-reply-choices` / PR #672, preserving the requested choice UI in the running development app. This is issue #673 only; target the parent until it is merged.

1. Reproduce explicit commentary after visual inspection ending idle instead of reaching transcription approval. Add offline regression for phase extraction/stream metadata/history restoration and internal evidence projection.
2. Implement phase-aware bounded graph continuation and phase-preserving history. Retain unknown phase/provider compatibility, cancellation, failures and denials.
3. Verify real frame context remains model-visible while no fake user row is displayed. Run focused regressions and root typecheck/tests/build.
4. Obtain independent specification/code/security review, push focused stacked PR and report unverified provider/native behavior. No live model/provider request, user-project edit or stopped probe replay.

Official contract: https://developers.openai.com/api/docs/guides/reasoning and https://developers.openai.com/api/reference/resources/responses/methods/create . This addresses the explicit commentary path; it does not promise that a model emitting an unmarked/final answer will always execute the requested edit.

## Verification

- Red: explicit commentary ended idle without transcription approval, loop handling did not report an error, and restored phase was lost (three failing regressions).
- Green: the real graph/session reaches separate transcription and child-edit approvals after inert frame inspection and commentary; no mocked write runs before its approval. Final questions/unmarked providers stop normally, repeated commentary is bounded, cancellation settles, failed tools do not trigger continuation, and phase survives history/replay.
- Main-marked frames remain in model context but no longer appear as fake user text; literal user text resembling the internal evidence prefix is retained.
- Root typecheck and build passed. Root suite: 1,669 passed, 12 existing skips; 286 files passed and 4 skipped.
- No live/paid model request, user-project mutation or runtime installation. Real provider response phase for the reported historical turn was not logged and cannot be retroactively proven; the faulty code path was reproduced with explicit metadata. Native Windows/Linux behavior and actual provider adherence remain unverified locally; CI must assess platform checks.
- Independent specification and code/security reviews found no actionable blockers. Both independently ran four focused suites (35 tests passed). PR: https://github.com/Theorvane/OpenScene/pull/674 .
