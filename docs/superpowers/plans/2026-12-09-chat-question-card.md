# Chat Question Card Implementation Plan

> **For agentic workers:** Use executing-plans to implement this plan task-by-task.

**Goal:** Improve #671 using the supplied question-card reference.

**Architecture:** Keep validated assistant metadata and ordinary chat submission. Render one composer-adjacent card with numbered actions, visible submitted text, a custom answer form and local dismiss/reopen controls. Existing approval, queue, draft and model guards remain.

**Tech Stack:** React, TypeScript, shared UI controls, semantic CSS tokens, Vitest.

**Spec:** User reference image and issue #675. The reference defines the layout; implementation choices are local skip/dismiss without sending and optional backward-compatible question titles.

## Constraints and review focus

- Windows/macOS/Linux share the renderer; no native or packaging changes.
- Never overwrite a composer draft or interpret a choice as approval.
- Malformed metadata stays plain text; old choices without titles still work.
- In-flight double clicks, IME Enter, failed sends, stale questions and long text must remain safe.
- No modal, automatic focus grab, implicit defaults or paid provider calls.

## Tasks

- [x] Add failing parser tests for optional bounded question titles and card interaction tests for numbering, custom replies, IME, retry and dismissal.
- [x] Implement question contract, reusable card and Panel placement; remove inline message chips.
- [x] Verify Panel guards and reopen behavior; theme/layout checks at narrow widths in light and dark modes.
- [ ] Run root typecheck, tests and build, then independent specification and standards review; push a stacked PR targeting #674.

## Verification

- Red: optional question title rejected by old parser; new card module absent.
- Final local macOS: root typecheck, 1,671 tests passed / 12 existing skips, build and diff checks passed.
- Actual component + production CSS: light/dark at 320, 420 and 900px; numbered actions fit and remain focusable. Screenshots visually inspected. Hidden fixture is not a live-provider or OS keyboard-focus test.
- Ordinary chat path and existing tool approvals unchanged. Native Windows/Linux UI behavior awaits CI/manual coverage; no runtime, installation or packaging changes.
- Modern Web Guidance accessibility/forms used: native action buttons, labelled input, sibling forms, IME-safe Enter, semantic tokens and focus styling from shared controls. Reply actions submit immediately, so radio selection semantics do not apply. No analytics added.

## Independent review and correction

- Specification review found custom-answer draft loss on dismiss/reopen. A new Panel regression failed with an empty reopened input; retaining the same card under the native hidden attribute fixes it. A different question identity still resets the answer.
- Standards review found no hard violations. It noted that rejected-callback retry tests do not prove production transport failure UX: the ordinary chat controller handles transport errors itself and displays them in the transcript. That pre-existing contract is unchanged.
- Post-correction root typecheck, tests (1,671 pass / 12 skip), build and diff checks pass again. Additional 500px-high light/dark layouts at 300/320/420/900px keep the composer inside the viewport.
