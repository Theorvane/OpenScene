# Agent Notes

This directory keeps concise guidance for agents working on OpenScene documentation and code. Read the root `AGENTS.md` first, then use these notes for focused tasks.

Files:

- `rebrand.md`: product naming and compatibility rules.
- `compatibility.md`: identifiers that must not change.
- `tests.md`: verification commands and manual QA surfaces.
- `docs.md`: documentation style and scope notes.

Keep these files short. They are guidance, not a second README.

Current product: Timeline + node Canvas + editing agent over imported media. Use `docs/README.md` to find shared-core, workflow and verification guides; legacy generation fields exist for compatibility only.

- `skills/ffmpeg-skill/SKILL.md`: pinned upstream local FFmpeg editing skill; integration/capability boundaries in `docs/ffmpeg-skill-integration.md`.

The FFmpeg skill adapter points to the pinned `external/ffmpeg-skill` submodule. Initialize pinned submodules (`external/ffmpeg-skill` and `external/autoclip`) using `git submodule update --init --recursive`; run its Python tools from that external root, not the adapter directory.

AutoClip: read `skills/autoclip/SKILL.md`; pinned source is `external/autoclip`. The registered desktop preview tool validates source-second highlights before approved edits, without automatically starting the upstream runtime.
