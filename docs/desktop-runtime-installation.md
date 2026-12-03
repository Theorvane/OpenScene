# Desktop runtime installation

OpenScene installs tools only after an explicit request in Settings → Local Tools.
The desktop main process owns installer arguments, filesystem paths, status checks
and shutdown. Installer requests reject subframes, unknown runtimes and concurrent
installations; the tools are checked again before success is reported.

| OS | FFmpeg | Whisper.cpp |
| --- | --- | --- |
| Windows | Per-user WinGet Gyan.FFmpeg | Official b4938 x64 binary and pinned model |
| macOS | Existing Homebrew, `ffmpeg` formula | Existing Homebrew, `whisper.cpp` formula and pinned model |
| Linux | System package manager with graphical polkit authorization | Official b4938 Ubuntu x64/arm64 binary and pinned model |

Linux FFmpeg supports apt-get, dnf (`ffmpeg-free` on Fedora), pacman and zypper.
Repositories must offer the package. Polkit and a desktop authentication agent
must be installed; the app does not request a password in chat or use a root shell.
Other distributions can install FFmpeg externally and use **Check again**. System
package transactions are owned by the privileged OS package manager and may finish
after the unprivileged app/authorization client exits; forcibly killing privileged
package transactions risks corrupting the package database. App-owned Unix runtime
downloads and their process groups are terminated on timeout/shutdown.

Linux Whisper installation requires bash, curl, tar and sha256sum, plus the upstream
binary's compatible glibc/libstdc++/libgomp runtime libraries. Alpine/musl is not
compatible with the Ubuntu binaries. The app installs no Linux build toolchain and
does not change system libraries. A custom compatible build can be configured via
OPENSCENE_WHISPER_CPP_PATH and OPENSCENE_WHISPER_MODEL_PATH. SHA-256 values are
pinned from the official ggml-org/whisper.cpp b4938 GitHub release asset digests;
the pinned model revision and checksum match the existing Windows installer.

Archives and the model are verified before use; the CLI health check runs before
the managed executable is replaced. Sibling shared libraries remain next to the
upstream binary. A regular executable wrapper satisfies the runtime resolver's
symlink protection. The model and runtime live under Electron userData, not in the
application bundle. The Linux shell script is included as a packaged resource.

The proposed workflow in docs/ci/desktop-runtime-platforms.yml runs runtime boundary
tests, typecheck and production builds on Windows, macOS and Linux, alongside the
full repository test job. Move it into .github/workflows/ to activate it. Publishing
actions workflows requires GitHub workflow write permission; the current credentials
cannot publish that directory. Ubuntu also verifies the official
binary without downloading the model. Native OS permission prompts, package
repositories and all Linux distributions still require explicit testing; platform
selector mocks do not establish native installation success.
