# Scoped Agent Approvals Implementation Plan

> **For agentic workers:** Use executing-plans, test-driven-development and independent code-review.

**Goal:** One visible approval covers repeated similar transcription/edit operations in the same conversation and project.

**Architecture:** Reuse existing `always` decision for an explicit shared allowlist of capability groups. The primary button names scoped reuse; the secondary one-call action stays `approve`. Main graph stores group/project/model/auth/endpoint grants in its private conversation checkpoint, and updates local grants immediately so five same-turn range calls do not ask five times. Exact-action, spend, export and external-service operations retain their gates.

**Tech Stack:** TypeScript, LangGraph, React shared controls, Vitest.

**Spec:** User request and issue #677; no global grants or dependency installation. Transcript history does not carry permission grants across process restarts.

## Tasks

- [x] Reproduce parallel range re-prompts, isolation and one-call/denial in graph/session tests.
- [x] Add shared typed groups and scoped graph reuse, preserving unrelated exact-call/spend rules.
- [x] Explain the scope in the renderer and default to grouped approval when eligible, retaining a one-call option.
- [x] Test same-turn and subsequent-turn reuse, project/model/conversation/reset/compaction boundaries and renderer actions.
- [x] Verify root typecheck/tests/build and independent specification/standards review, then stacked PR to #676.

## Evidence and limits

- Before fix, graph regressions failed: five parallel ranges re-prompted, timeline tools did not share a group, and the old tool-name grant leaked across projects. UI regression showed the old one-call primary button.
- After fix: root typecheck, 1,683 tests passed / 12 existing skips, build and diff checks passed on macOS. Focused coverage includes same-turn/subsequent-turn reuse, one-call/denial, project/model/auth/endpoint/conversation isolation, reset, compaction, unknown/out-of-project eligibility, spend/exact-call overrides and both approval buttons.
- No actual media, provider, paid inference or native process was invoked. Windows/Linux execution remains CI evidence, not locally claimed. No packaging/runtime changes.
- Existing shared controls preserve semantic theme and native keyboard behavior. Previously retrieved Modern Web Guidance forms/accessibility guidance applies to the changed action buttons.

## Review and development app

Independent specification and standards/security reviews found no blockers or hard violations at 24dbef8. Both reviewers ran the 17 focused offline tests. Scope computation readability is an optional quality suggestion; production restart permission clearance follows private checkpoint lifetime/restoration design and is not a native restart acceptance test. The owned development server/app were cleanly stopped and restarted with the new main bundle; renderer HTTP 200 and one new owned Electron app confirmed. No real provider request or media work was triggered.

PR: #678, stacked on #676. Platform CI remains pending; no merge performed.
