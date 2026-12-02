# Requested Shorts review and selected batch output

Related: THE-6, Backend item220, Orchestrator item15, GitHub #604. This repair is separate from PR603's synthetic acceptance harness.

The November 28 conversational-workspace decision removed the default Shorts workspace, while retaining requested Shorts through approved agent tools. PR599 kept the durable services and legacy components but removed the visual review mount. Investigation initially followed the `videoList` prop in TimelineEditor; an actual mounted test demonstrated that its WorkspaceShell has `showSidebar=false`. The visible list is in App's single outer sidebar. The repair connects that actual mount rather than restoring the default panel.

## Workflow

Request Shorts through the existing agent, with its configured model and separate provider-use approval. No frontend keyword matching or automatic analysis is added. Once a durable source job has recipes, its video-list entry offers **쇼츠 후보 검토 · 선택 일괄 내보내기**. Restored jobs offer the same explicit entry without restarting analysis.

Review source ranges, reasons and caption evidence; choose candidates and explicitly approve creation of separate result projects. Open a result in the shared editor to edit boundaries, manual portrait transforms and captions. Natural, Precision and Node continue using the existing controller, history and Save. This panel has no second timeline history or inline result drafts.

If navigation encounters dirty work, it offers **저장 후 이동** or **계속 편집**. A failed or superseded Save keeps the draft and blocks navigation. The ordinary video-list result action also requires an explicit Save instead of silently saving. Requested result navigation uses an optional guarded-open contract: another project, newer open request, fresh local edit, closed review or unmount invalidates the pending reply. Existing unguarded callers retain their previous contract.

Independent review of the first candidate reproduced two gaps: an ordinary result action could accept an edit made while its project-list refresh was pending, and closing/reopening review could revive an old open request. Navigation now captures project generation/load epoch/request ownership before prerequisite IPC, not just before `openProject`. Review activation has a monotonic epoch covering close/reopen, workspace hide/show and unmount; refresh/open/Save continuations cannot acquire authority from a later activation. Mounted regressions retain both reviewer repros and exercise those transitions at each asynchronous boundary.

Return to the source job retains the panel's candidate/result selection. Closing and reopening review retains its selection while the workflow remains mounted. Choosing another job resets that job-specific selection; it never saves or discards the shared editor. Unrelated projects hide the old review and stop its polling. Selection itself is session UI state, while jobs/projects/export references remain durable; restart requires explicitly opening the restored job again.

Choose saved result projects and approve **one** selected batch export. The existing `shortsExport` service receives the exact selected result IDs and creates a parent-linked run. A dirty current editor blocks batch output until explicit Save. Partial results and cancellation cleanup remain visible; retry includes failed/cancelled outputs and excludes completed outputs. File-open actions require a matching public completed export record; paths remain in main.

## Boundaries and verification

No new pipeline, backend storage, model/ASR inference, mobile/CUA stack, native automation or precision implementation is added. Imported source media and source projects are not modified by result editing. Manual crop remains manual; no face tracking or frame-accurate preview claim is made.

`tests/requestedShortsHost.test.ts` mounts actual App, VideoResultsList, requested workflow/panel and TimelineEditor using the real timeline controller. The AppShell chrome and unrelated media/canvas/settings widgets are isolated; IPC is deterministic. It checks explicit/restored entry, no autorun, exact selected-only single-batch payload, shared edit/Undo/Redo, prior dirty baseline, boundary/caption saves, explicit return, Save failure/deferred race, unrelated-project/new-request/local-edit/closed-review/unmount rejection, cancellation versus cleanup, partial results and failed/cancelled-only retry. These are mounted renderer contract tests, not native GUI or live provider evidence.

Use root `npm run typecheck`, `NODE_OPTIONS=--no-experimental-webstorage npm test -- --maxWorkers=2`, and `npm run build`. Node26's process-scoped Web Storage option is needed by the installed jsdom tests; no global environment change is required. Existing opt-in `scripts/verify-shorts-product.mjs` and the separately pinned PR603 harness provide actual local FFmpeg service/media checks; their receipts must name the tested product SHA and external harness provenance. Four individual exports cannot substitute for the selected batch test.

Native review/playback/edit/export and graceful app-profile restart remain separate, unexecuted acceptance requirements for this repair. Deterministic ranking/captions establish orchestration and rendering only, not real provider/ASR quality. Exact-head independent specification/code review and CI are required before any merge; THE-6 is not completed by this repair alone.
