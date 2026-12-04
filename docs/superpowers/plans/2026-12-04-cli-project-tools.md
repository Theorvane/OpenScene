# CLI project tool connection

User reports that an agent refuses to inspect the selected video and asks for pasted transcripts or switching editor modes. Inspection confirms localCliChat discarded system/tool messages, explicitly claimed no tool access, and received no registered tool schemas. Renderer also skipped saving the current project for CLI requests.

Keep the existing graph, source/project guards, schema validators, approval interrupts, spend gates, cancellation and local CLI isolation. CLI-native shell/files/MCP remain disabled. Send path-free project context, actual registered tool schemas and role-labelled tool results to the model; parse bounded structured tool requests into graph AIMessage tool calls. The graph alone executes them. Include tool call history so approvals/results are not repeated. No fallback to API credentials or automatic model change.

Pass actual frame images using Claude structured stream input and Codex temporary main-owned image attachments, retaining source timestamp associations. Reject unsupported visual transport explicitly rather than invent visual observations; Antigravity can still use timeline/transcription tools. OpenCode remains unavailable under its existing isolation gate. Existing no-tool utility consumers retain plain/JSON response behavior.

- [x] Regression tests: context/results preserved, registered/schema-valid calls only, no replayed call IDs, text-only utility compatibility, bounded prompts/images.
- [x] Protocol builder/parser and isolated transport image support.
- [x] Model factory passes registered tools; renderer prepares saved project for all transports.
- [x] Offline graph integration: inspect timeline, real frame message, transcription approval/result, edit approval/result, denied edit and malformed/unknown call rejection.
- [x] Root typecheck/tests/build and independent review; publish focused stacked PR after #639, without merging concurrent work.

Stacked base f51d8c9 / #639, which itself preserves pending CLI integration #637. This change is the user's requested correction to the prior text-only seam, not permission to enable arbitrary CLI-native tools or remove approval.

Validation: root npm test 270 files / 1,565 tests passed (four existing optional tests skipped); root build including typechecks passed. Real registered tool catalog serializes inside the transfer budget. Offline child-process-to-graph tests verify timeline/frame evidence, transcription approval, edit approval and denial. Renderer test verifies CLI requests wait for saved project preparation and are not sent if it fails. Codex progress-plus-final-JSON test failed before the final-response fix, then passed; image bytes/0600 permissions/cleanup and running-child cancellation cleanup passed. Protocol tests reject unknown/schema-invalid requests and excessive context/images. Independent read-only specification/security review recheck found no remaining blockers. No live paid-model request or user-project mutation was executed for validation. Native Windows/Linux CLI subprocess/image transport remains unverified.

Transport references inspected: installed Codex exec --help advertises --image, installed Claude --help advertises stream-json input, and Anthropic message content supports typed base64 image blocks (https://platform.claude.com/docs/en/build-with-claude/working-with-messages). No dependency/model installation, credential switching or native CLI tool enablement was added. Antigravity's image transport is not assumed: its catalog excludes watchProjectVideo and a supplied image fails explicitly.
