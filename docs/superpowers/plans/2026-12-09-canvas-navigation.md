# Canvas Navigation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Make the current canvas convenient to navigate with ordinary wheel, pointer and keyboard.
**Architecture:** A renderer hook owns native event lifetimes and pending scroll anchors. The existing canvas owns zoom state and bounds. No project media/layout mutation for viewport navigation.
**Tech Stack:** React, TypeScript, DOM events, Vitest/jsdom.
**Spec:** docs/superpowers/specs/2026-12-09-canvas-navigation-design.md

## Global Constraints
- Preserve existing timeline shortcuts and persisted compatibility identifiers.
- Use existing shared controls/theme tokens; no dependency or experimental API.
- macOS, Windows and Linux use identical DOM behavior; report unverified hardware flows.

## Review Focus
- Repeated wheel events before React paint must preserve the cursor anchor.
- Inputs, buttons, audio controls, menus/dialogs and IME composition keep native keys.
- Space panning must not trigger timeline playback or move a node.
- Pointer cancel, lost capture, window blur, inactive tabs and unmount clear pan state/listeners.
- Zoom clamps and toolbar/reset/fit use consistent anchors after resize.

### Task 1: Navigation hook
- [ ] Add failing DOM hook tests for wheel anchoring/clamps/units, keyboard focus, native controls, drag and cancellation.
- [ ] Implement `useCanvasNavigation` in src/renderer/src/editor/useCanvasNavigation.ts with cleanup and synchronous pending anchors.
- [ ] Run focused tests, verify green.

### Task 2: Canvas wiring and help
- [ ] Wire native event hook to VideoConnectionCanvas viewport, zoom toolbar and fit bounds.
- [ ] Add shared Button disclosure and readable help; add theme-token focus/pan styles.
- [ ] Run focused, rendererTheme, root typecheck/tests/build and independent whole-branch spec/standards review.
- [ ] Push draft stacked PR, restart owned dev process and verify endpoint. Do not merge before CI/review.
