# OpenScene development

Follow AGENTS.md for architecture, security, compatibility identifiers and verification.

The product edits imported media through Timeline, a node Canvas and an editing agent over one saved project. Apply canvas results to the timeline before preview/export. Shared modules own blocks, templates, original-input snapshots, node layout and atomic editing batches; agents discover the same capabilities.

Main-process services own files, credentials, FFmpeg, transcription, publishing and desktop tool execution. Desktop is the active platform and mobile support is deferred; shared editing decisions live in `src/shared/`. Preserve approval boundaries: optional paid generation (Google Flow, Gemini, cloud video and OpenAI/ElevenLabs TTS) requires fresh per-invocation approval with main-only key custody, MiniMax REA paid execution remains disabled (`paidExecutionAllowed: false`), and external public media hosting is off by default.

Run root typecheck, tests and build. Existing project codecs must preserve imported assets and timelines from earlier versions.

Start documentation updates with [the documentation index](docs/README.md). Record verification by revision and distinguish actual app tests, scripted tool calls, model conversations and mobile-device checks.
