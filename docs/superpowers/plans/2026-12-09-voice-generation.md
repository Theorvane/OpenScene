# Voice Generation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement task-by-task.

**Goal:** Generate and save editable-project narration with OpenAI and ElevenLabs.
**Architecture:** Shared validated requests and state; main-only bounded provider adapters, jobs and import; narrow preload, themed dialog/settings and per-call approved agent tools.
**Tech Stack:** TypeScript, React, Electron, ws, Vitest.
**Spec:** docs/superpowers/specs/2026-12-09-voice-generation-design.md

## Global constraints
- DesktopmacOS/Windows/Linux, mobile deferred; preserve all identifiers and provider credential boundaries.
- No paid/live provider calls or user media changes during implementation.
- No secrets/paths/audio bytes in renderer except protocol preview and returned asset metadata.
- Per-generation consent and no retry-after-spend; cancellation may not prevent provider charges.

## Review focus
- Connection change between approval and execution fails before network.
- Provider error/control payloads and malformed/oversized audio cannot leak or publish.
- Cancellation while connecting/generating and late completion cannot publish a ready result.
- Concurrent import/metadata failure cannot duplicate assets; shutdown keeps imported audio.
- Project switch/unmount while loading/generating cannot update a different editor.

### Task1: Shared contract and transports
Files: shared/speechGeneration.ts, main/speechGenerationProviders.ts, tests/speechGenerationProviders.test.ts, package/locks.
- [x] Red tests for strict requests, provider mapping, bounded PCM/WAV bytes and fake HTTP/WS success/error/abort/no-retry.
- [x] Implement current Realtime events and ElevenLabs binary contract, sanitize failures and close all resources.
- [x] Verify focused tests and dependency locks.

### Task2: Main service and agent
Files: main/speechGenerationService.ts, main/speechGenerationTools.ts, main/index.ts, shared IPC and preload; tests/speechGenerationService.test.ts and speechGenerationTools.test.ts.
- [x] Red tests for pinned connections, job lifecycle, guarded preview, concurrent idempotent import, cancellation/shutdown and deleted saved ancestry.
- [x] Implement typed channels, main service and exact per-call approved agent tools; update inactive voice scope docs/guidance.
- [x] Verify focused tests/typecheck.

### Task3: UI and integration
Files: renderer SpeechGenerationSettings.tsx, GenerateSpeechDialog.tsx, SettingsWorkspace/ShotStudio/translations; tests actual app/dialog.
- [x] Red DOM tests for explicit consent, connection/voice changes, preview/save and late-response guards.
- [x] Use shared theme controls; merge imported assets into current editor without replacing unsaved timeline state; expose optional placement.
- [x] Root typecheck/tests/build and theme tests (1772 passed / 12 platform or optional skips on macOS).
- [x] Independent spec/standards review; push stacked draft PR, restart owned dev app, report native/provider limitations.

## Final evidence

- Independent specification and standards review approved the implementation at `aeaba1d`; incremental sandbox-preload fix `6daf03d` was separately reviewed with no blockers.
- Corrected connected-provider voice discovery, connection replacement admission race and cleanup after a committing save; regressions first reproduced failures.
- Split runtime channel constants from Zod schemas after actual sandboxed Electron startup exposed the dependency boundary. Built preload now requires only Electron.
- Root typecheck, 1,772 tests (12 existing platform/optional skips) and build passed on macOS. Shared theme, fake HTTP/WebSocket, service/agent, DOM and real editor asset-merge checks passed.
- Draft stacked PR: https://github.com/Theorvane/OpenScene/pull/700 . Latest three-platform CI must pass before merge; no merge requested/performed.
- Owned dev server restarted with the final code: HTTP 200 on localhost:5173, one Electron main process, no preload-load or uncaught renderer errors in the fresh startup log.
- Live paid API quality/account entitlement, packaged audio playback and native Windows/Linux behavior remain unverified. No real credentials/provider generation, user media changes or model downloads were used.
