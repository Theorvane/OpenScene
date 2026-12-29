# OpenScene documentation

OpenScene is a desktop creation, editing and publishing studio with natural-language editing. Describe what you want, review the result, and refine it with timeline and node-based editing.

Currently live desktop surfaces include natural-language requests → precise Timeline refinement → Canvas workflows and quick-start recipes over supplied media, optional separately approved generation (Google Flow, Gemini reference images, cloud video and OpenAI/ElevenLabs TTS), and publishing delivery for exports. A core desktop workflow turns local video files into multiple reviewable, editable shorts and batch exports; see [current scope](local-shorts-backend.md) and [verification limits](shorts-media-validation.md). The planned Personal Content Studio phases in the [2026-12-29 design](superpowers/specs/2026-12-29-personal-content-studio-design.md) and [implementation plan](superpowers/plans/2026-12-29-personal-content-studio.md) are not current capabilities. These guides distinguish current behavior from planned work; broader reusable recipes, CUA and Jev integration remain roadmap work.

## Using the editor

- [Product and setup](../README.md): editing flow, installation and commands.
- [Canvas workflows](canvas-workflows.md): quick starts, 12 blocks, original inputs and arrangement.
- [Menus and layout](editor-menu-layout.md): desktop controls.
- [Appearance and applied themes](design/signal-magenta.md): seven theme families, light/dark modes and native app screenshots.
- [Precise clip manipulation](timeline-snapping.md): snapping, trims and manual checks.
- [Caption delivery](planning/2026-09-07-subtitle-delivery.md): burn-in and sidecar rules.

- [Desktop-first scope](desktop-focus.md): mobile suspension and restoration boundary.

## Developing

- [Editor design](../DESIGN.md): interaction and processing semantics.
- [Shared project architecture](architecture/editor-project.md): timeline, graph and platform ownership.
- [Agent capabilities and boundaries](hybrid-ai-editor-direction.md): discovery, atomic edits and multimodal evidence.
- [OpenScene-owned editor surface](adr/0002-openscene-owned-editor-surface.md) and [OpenCut retirement note](opencut-integration.md): workbench ownership and superseded [ADR 0001](adr/0001-opencut-presentation-boundary.md).
- [FFmpeg integration](ffmpeg-skill-integration.md): coding-agent skill versus in-app tools.
- [Legacy metadata](architecture/ai-project-domain.md): compatibility with earlier projects.
- [Contributing](../CONTRIBUTING.md) and [agent guide](../AGENTS.md): development requirements.

## Verification and delivery

- [Canvas-to-export verification](canvas-export-verification.md): recorded execution and acceptance checks.
- [Linux media-analysis environment](media-analysis-environment.md): media tools, full-suite checks and Windows integration.
- [Menu and bridge analysis](rea-editor-evidence.md): optional analysis of OpenScene's own build.

Test records describe their named revision and environment. Device tests, model conversations and static analysis have separate verification scopes.
