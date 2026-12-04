# Desktop design tokens Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Apply detailed Orca-derived design roles, a new complete color system and consistent typography throughout the OpenScene desktop.

**Architecture:** Inventory reference values separately from authored product palettes. Generate palette CSS from JSON, bridge existing semantic aliases, and load the same local UI font everywhere.

**Tech Stack:** Electron, React, CSS custom properties, local WOFF2, Node generation/inspection tools.

**Spec:** docs/superpowers/specs/2026-12-03-desktop-design-tokens.md

## Global Constraints
- Desktop scope only; no mobile implementation or new product features.
- Keep persisted theme and preset IDs unchanged.
- Preserve actual video pixels and authored subtitle font settings.
- Existing known push403 blocks claiming remote integration.

## Review Focus
- Old saved preset IDs must retain their settings and resolve to the corresponding refreshed palette.
- Secondary and faint text must remain readable across every surface and theme.
- Native inputs, menus and window surfaces must follow the selected mode.
- Font fallback must preserve readable Korean without a network connection.
- Selection must remain subtle while keyboard focus stays visible.

### Task 1: Reference inventory and authored foundations
- [x] Extract all desktop CSS custom properties with source/condition provenance and bundle licensed Geist.
- [x] Record applicable role mappings and reference-only scopes.
- [x] Author complete light/dark palette variants and a reproducible CSS generator.

### Task 2: Whole-application role and typography integration
- [x] Remove competing old palette blocks and connect current aliases to shared roles.
- [x] Apply surfaces, control states, text/typography hierarchy, chat/menu/status/editor roles.
- [x] Keep saved theme identifiers, preview/export media and caption font contracts intact.

### Task 3: Validate and review
- [x] Extend computed-style checks with surface/text/state/typography and contrast requirements; observe failing checks before fixes.
- [x] Verify production CSS previews and real WOFF2 loading without user projects.
- [x] Run root tests/typecheck/build; independent read-only review and resolve important findings.
- [x] Commit focused changes and record local integration limits in #632.

Completed locally. The user confirmed the actual application screen is acceptable; the theme direction is retained. Card scope was added by the user and completed without changing job truth/approval callbacks. Native OS device verification remains limited as described in the spec.
