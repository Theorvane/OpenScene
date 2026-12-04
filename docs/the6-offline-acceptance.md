# THE-6 desktop offline fixture acceptance

Tracking: [THE-6](https://linear.app/theorvane/issue/THE-6/validate-review-editing-and-batch-export-of-3-5-shorts-from-one-video), Backend item220, originating Orchestrator item15, [GitHub #602](https://github.com/Theorvane/OpenScene/issues/602).

This harness proves bounded deterministic service orchestration and local rendering. It does not prove provider ranking, ASR accuracy, editorial quality, native playback, a native application/profile restart, or hard-crash recovery. `paidExecutionAllowed=false`. No product implementation, persisted identifier, mobile surface, or CUA stack is introduced.

## Reproduce

Use the installed compatible binaries through process environment overrides, without changing global PATH:

```sh
VIDEO_TOOL_FFMPEG_PATH=/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg FFMPEG_PATH=/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg FFPROBE_PATH=/opt/homebrew/opt/ffmpeg-full/bin/ffprobe node scripts/verify-shorts-offline.mjs
VIDEO_TOOL_FFMPEG_PATH=/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg FFMPEG_PATH=/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg FFPROBE_PATH=/opt/homebrew/opt/ffmpeg-full/bin/ffprobe node scripts/verify-shorts-product.mjs
npm run typecheck
NODE_OPTIONS=--no-experimental-webstorage npm test
npm run build
```

Both opt-in runners require a clean tracked checkout, preserve unique temporary artifact directories, refuse existing generated test paths, and remove only their own generated tests. They record tested commit and harness hashes. The offline runner also records executable hashes, Node runtime, fixture probe, approvals, durable IDs, edits, output hashes and measurements in `execution.json` and `acceptance.json`. Logs printed by the commands identify each artifact directory; these are local evidence, not uploads.

## Existing seams and assertions

`ShortsService.providerFor` receives four deterministic evidence-tagged candidates from authored cues. `buildAgentChatGraph.createModel` supplies scripted tool proposals to the actual `AgentChatSessionManager`. Actual `createAgentChatTools` dispatches through `OpenVideoMcpServer` to the real selection/materialization/export services. Each selection, materialization and batch export pauses for approval and receives an explicit fixture approval response; no tool result or MP4 is fabricated. This exercises the approval contract, not a human interacting with native controls.

`shorts-offline-media.mjs` uses the existing `shorts-media.mjs` subprocess/probe/decode verifier to generate one 24-second source with four six-second red/green/blue/yellow sections and 440/660/880/1100 Hz tones. Captions are explicitly authored, even though the existing transcription document schema names its engine `whisper.cpp`. No inference runtime is called. Candidate ranges initially span 0.5–5.5 seconds of each section. Reviewed result ranges are 1–5 seconds of each section. Each isolated result receives a saved manual transform (scale 2, alternating horizontal offset) and revised four-second caption.

Four real `ExportIpcService` MP4s are checked for 1080×1920, square pixels, H.264/yuv420p, AAC, 30 fps, duration within 0.1 seconds, full video decode, audio RMS, expected tone frequency within 6 Hz, expected section RGB within 25 levels and white caption pixels at one second. Saved title text/timing provides identity evidence; pixel samples are not OCR or complete caption timing verification. Scale 2 is the product's existing bound: the wide source remains letterboxed vertically. This tests a portrait canvas and manual transform, not face tracking or full-bleed crop precision.

Original fixture bytes and raw saved source `project.json` bytes are hashed before and after. Result project IDs are distinct. Completed-only aggregation is checked after export. In-process fetch/http/https/socket tripwires record zero attempts during the fixture; they are not an OS firewall or a native application network guard.

Fresh services reconstruct saved projects and Shorts jobs, then use public `ExportIpcService.getExportJob` and output actions. Completed export recovery already exists through `readCompletedExport`: path-free provenance binds opaque ID, output name, size and SHA-256 to safe local files. The shell callback is injected to avoid launching a GUI. Reconstruction checks stable IDs, retained edits, one batch entry and no selection/render rerun. There is no new storage format or migration.

The extended existing `shorts-product.integration.ts.template` separately exercises a real running export cancellation: acknowledgement versus cancelling/cleanup state, child exit, staging/output cleanup, independent work and prior-output preservation. It corrupts only an isolated result's imported media copy to cause one real per-output failure, repairs that fixture copy, retries only the failed result, preserves the completed sibling and original parent status, and reconstructs settled partial/cancelled/retry Shorts records. This is separate from the four-output fixture and uses service APIs directly.

`completedExportRecovery.test.ts` covers public recovery refusal for missing output/receipt, malformed receipt, unsafe filename, wrong hash/size, invalid project identifier, unfinished record and symlinked receipt. No restored queued/running record starts work. Existing `manualTimelineSaveRace`, `shortsWorkspaceProjectBoundary` and `liveWorkspaceDraftLifetime` contracts cover dirty drafts, Undo/Redo, late saves, project navigation and no implicit save/discard. These are renderer/service contract evidence, not native result-editor acceptance.

## Provenance and retained negative evidence

Fresh authenticated `origin/dev` was `1c2f6fa48623f6b4c1bb3ac1605707e3c807a084`, tree `006d253df796d9c6ec1acb93a8a5b209e0ce12d3`; it happened to equal the historical THE-5 head after a fresh fetch. Initial workspace was clean. Each repository access used an account-scoped personal credential, with same-subprocess `gh api user` assertion for `sjungwon03`; credentials were neither printed nor persisted. Commits use personal author/committer identity.

Initial execution was blocked by absent dependencies/submodules and `/opt/homebrew/bin/ffmpeg` lacking `drawtext`. Coordinator subsequently authorized isolated exact-lock provisioning after Infra found installed `ffmpeg-full`. Provisioning was `npm ci --ignore-scripts --no-audit --no-fund` plus exact recorded submodule checkout; no lifecycle script was enabled, global tool installed or model downloaded. The lockfile, package manifests and gitlinks are unchanged. Dependency retrieval and authenticated GitHub/submodule access are setup network, distinct from zero product/provider HTTP attempts in the guarded fixture. AutoClip was checked out solely for repository attribution tests; no upstream AutoClip was executed.

Node v26.8.2; npm 11.19.1; lockfile v3 SHA-256 `81e13871580d4d0d1bcc9d3aa8f81b21f8f14e352563a4eb6fb61aab30f74521`. No root engines constraint is specified. Exact submodule pins: FFmpeg skill `3145261a1c19f399b9520fad7fdac741871e1426` (all manifest hashes matched), OpenCut `56fd309f648b129db3348728ba90a825cbaebc04`, AutoClip `39c856b0277cd22e730002f693ca333da1f625ba`.

Installed FFmpeg and FFprobe are 9.0.2 at `/opt/homebrew/Cellar/ffmpeg-full/9.0.2_3/bin/`. SHA-256 respectively `679c3d4378fdc6f0c65705e479a186d1ed2cfc70ba78f1d2f439f10e17dc297a` and `c060197804d14778c5a939de48e30295656d50e54825d4f65ba8cd0fd3aa36b7`.

An early new-harness run at `fc373c5` failed because the fixture placed its caption outside the frame; it is preserved at `/var/folders/52/184zjb3537jbj6ndp0tjb70w0000gn/T/openscene-the6-N8drzW`. Fixed fixture evidence at `2bd28df` is preserved at `openscene-the6-k2jbIL` under the same temporary parent. Its claimed export-restore failure was an erroneous harness assertion against a fresh internal `ExportJobStore` map. It missed the existing public provenance recovery and must not be cited as a product defect. Correct public-path reconstruction passed at `3ab2f2f` (`openscene-the6-k5RRem`); no product persistence fix was made.

The initial typecheck/renderer integration failed before OpenCut was initialized; checks subsequently passed. Default Node 26 test execution encountered four undefined localStorage failures; the process-scoped `--no-experimental-webstorage` switch resolves those without product edits. A later full run had one `assetLibraryConcurrency` same-size mutation timing failure; its targeted rerun passed. Preserve both observations; do not call that failure a proven baseline or silently erase it with a rerun. Final-head check receipts belong in THE-6/PR evidence.

## Remaining acceptance boundaries

| Requirement | Evidence / remaining gap |
| --- | --- |
| Four reviewed editable shorts and actual MP4s | Guarded deterministic fixture, actual approvals and FFmpeg |
| Range/audio/portrait/caption checks | Probe/decode/samples plus saved reviewed timeline; no OCR/precision claim |
| Source preservation | Original media and raw source-project before/after hashes |
| Failure/retry/cancellation cleanup | Separate real-media service integration |
| Dirty baseline Undo/Redo and save races | Existing renderer contracts; native four-result edit interaction unrun |
| Graceful service reconstruction | Public completed receipt recovery, saved edits/jobs, no rerun |
| Native application/profile restart | Unrun; service reconstruction is not a substitute |
| Native screenshots/playback | Unrun; decoded output contact sheet is media evidence only |
| Native GUI eligibility | Cua Driver 0.62.1 status and read-only TCC preflight: AX/Screen Recording granted; direct capture untested. Exact app eligibility, isolated profile/network guards and exclusive operator must still be established before launch |
| Mobile verification | No `mobile/` directory exists at integrated pin; preserve its landed removal |
| Real model/ASR/whole-flow quality | Unverified by authored fixtures |
| CI and exact-head independent review | Required before readiness; no merge authorized |

THE-6 remains incomplete. Native launch, remote transfer/execution, deployment, merge and issue closure are not implied by this harness.
