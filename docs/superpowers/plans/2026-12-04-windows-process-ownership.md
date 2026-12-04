# Windows owned process supervisor design

Goal: resolve issue636's exited-leader descendant leak without selecting processes by PID or weakening Windows support.

The existing taskkill /PID /T approach cannot recover the tree after the leader exits. A watcher cannot safely reconstruct identity after PID reuse. Assigning an already spawned target to a job also races immediate descendants; creating it suspended and assigning afterward can orphan the suspended child if the launcher is killed between creation and assignment.

Use a small native supervisor that creates a non-inheritable kill-on-close Job Object and assigns **itself** to it before creating any target. The target and normal descendants inherit job membership atomically as part of process creation. The supervisor must not set breakaway flags. Startup and nested-job failures return before the target is launched. This follows Microsoft's documented implicit job inheritance and nested-job model, using only supported Job APIs; no new privileged service or Node native ABI addon is needed.

The app holds the supervisor ChildProcess handle. Cancellation/timeout/shutdown terminate that handle, never an exited numeric PID. A dedicated inherited control pipe also detects app disappearance: EOF makes the supervisor exit, closing its non-inherited job handle. The target receives only duplicated standard input/output/error handles using an explicit inheritance list. Target argv uses Windows CRT quoting and an explicit resolved executable; no shell. Target exit status is forwarded, and supervisor exit also disposes lingering owned descendants. POSIX detached group behavior remains unchanged.

Implement source and a build script using installed Visual Studio Build Tools (no dependency downloads). Compile /MT x64 and ARM64 helpers, package them only in Windows extraResources, choose runtime architecture under main-owned resource paths, and fail with an actionable message if the helper is missing. Existing Windows packages remain x64, with ARM64 helper available for native source/dev or future supported packaging. Release workflow must invoke helper build before electron-builder.

Test-first plan:

1. Add portable tests for supervisor resolution and missing-helper rejection before launch; observe failure before implementation.
2. Add bounded inert native Windows tests requiring built helper: input/output/exit/argv; cancellation, timeout and registry shutdown while target immediately spawns descendants; leader exits before descendant, observing output pipe closure and heartbeat cessation; startup failure and incompatible nested ownership fail closed; unrelated sentinel stays alive. Finally cleanup only the owned supervisor handle/control pipe, never descendant PIDs.
3. Implement supervisor, build scripts and registry spawn wrapper; route existing CLI/model-discovery/app-server and Windows installer tree launches through it. Preserve non-tree FFmpeg/transcription behavior and POSIX cleanup.
4. Integrate Windows build/resource checks and native CI tests. Root typecheck/tests/build on three OS families. Compile ARM64 as well as x64; distinguish compile/package coverage from native ARM64 execution if no ARM64 runner is available.
5. Update publication docs and PR637 body with exact final refs, checks and residual limits. Obtain independent specification and code/security review; resolve findings and repeat affected checks. Hold remains until native evidence and review pass, then guarded squash into dev with exact-head matching and closure verification.

Official references:
- https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects
- https://learn.microsoft.com/en-us/windows/win32/procthread/nested-jobs
- https://learn.microsoft.com/en-us/windows/win32/api/jobapi2/nf-jobapi2-assignprocesstojobobject
- https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-createprocessw
- https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-updateprocthreadattribute
- https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-exitprocess

Sources establish that children inherit their parent's job chain unless breakaway is allowed, and that an already job-assigned process can join a new empty nested job where the host permits nesting. No containment claim is made for privileged services/WMI creating processes on behalf of a tool, or for malicious arbitrary native code; CLI tools remain independently restricted by existing isolation gates.

The owner-control watcher uses TerminateProcess on its own pseudo-handle rather than asynchronously calling ExitProcess while main may hold CRT/DLL locks. Microsoft documents the DLL-detach deadlock risk when another thread's state is unknown. Normal target completion still forwards the leader exit status.

Native CI at 01677c3 compiled x64/ARM64 and passed all eight Windows ownership fixtures (job 144844370929), but the full Windows suite failed an existing assetLibraryConcurrency fixture after its 1,000 asynchronous writes exceeded five seconds; build/packaging were consequently skipped and the hold remains. That fixture now mutates a real file immediately after a completed copy read, while retaining actual copying/hashing/persistence, eliminating disk-speed scheduling as the test oracle. No asset-import production behavior changed. Final-head checks and independent review remain mandatory.
