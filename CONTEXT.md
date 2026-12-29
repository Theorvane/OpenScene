# Current project context

OpenScene is a desktop creation, editing and publishing studio with Timeline, a node Canvas and an editing agent over one project. Projects start with imported media or optional approved generation and end with reviewed exports or approved publishing deliveries.

- Timeline uses OpenScene-owned workbench presentation (`src/renderer/src/editor/workbench/`) with OpenScene's controller, shared rules and FFmpeg export.
- Canvas has 12 block types, four quick starts, typed connections, inline settings and final-output application to tracks.
- Node layout supports flow, grid, alignment and spacing. Source/block positions are saved and undoable.
- Processing preserves original inputs. Refresh inputs explicitly adopts the current timeline.
- The shared batch surface exposes 34 editing operations to desktop editing agents. Invalid batches do not partially save.
- Desktop multimodal review attaches timestamped source frames; transcription uses configured local FFmpeg/whisper.cpp runtimes.
- Desktop is the active platform; mobile support is deferred. Chat-based frame/speech inspection remains desktop-only.

Desktop generation surfaces (Google Flow, Gemini reference images, cloud video and OpenAI/ElevenLabs TTS), publishing delivery and production boards are active with per-invocation approval for paid generation. MiniMax REA paid execution remains disabled (`paidExecutionAllowed: false`), and external public media hosting is off by default. Legacy fields and identifiers remain for stored-document compatibility.

Read [AGENTS.md](AGENTS.md) before changing code. [README.md](README.md) introduces the product, [DESIGN.md](DESIGN.md) describes interaction rules, and the [documentation index](docs/README.md) links implementation and verification guides. Record verification against a specific revision; historical test counts are not permanent guarantees.
