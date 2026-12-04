// Main-owned Windows process lifetime boundary. No shell and no PID recovery.
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <io.h>
#include <cstdio>
#include <string>
#include <vector>

static void fail(const wchar_t* operation) {
  fwprintf(stderr, L"OpenScene process supervisor: %ls failed (%lu). No unowned fallback is permitted.\n", operation, GetLastError());
  ExitProcess(125);
}

static std::wstring quote(const wchar_t* arg) {
  // Match Windows CRT/Node argv quoting, including existing fixed cmd.exe
  // callers: options without whitespace must not gain extra quoting.
  if (*arg && std::wstring(arg).find_first_of(L" \t\n\v\"") == std::wstring::npos) return arg;
  std::wstring out = L"\"";
  size_t slashes = 0;
  for (const wchar_t* p = arg; *p; ++p) {
    if (*p == L'\\') { ++slashes; continue; }
    out.append(*p == L'"' ? slashes * 2 + 1 : slashes, L'\\');
    out += *p; slashes = 0;
  }
  out.append(slashes * 2, L'\\');
  return out + L"\"";
}

static DWORD WINAPI watchOwner(void* control) {
  char buffer[16]; DWORD read = 0;
  while (ReadFile(static_cast<HANDLE>(control), buffer, sizeof(buffer), &read, nullptr) && read) {}
  // EOF means the app no longer owns this supervisor. OS handle teardown closes
  // the sole job handle and kills its members, including descendants with pipes.
  // Main may be in CRT allocation or CreateProcess. Avoid DLL detach deadlocks
  // when its state is unknown (Microsoft's ExitProcess guidance).
  if (!TerminateProcess(GetCurrentProcess(), 125)) ExitProcess(125);
  return 0;
}

int wmain(int argc, wchar_t** argv) {
  if (argc < 2) { SetLastError(ERROR_INVALID_PARAMETER); fail(L"arguments"); }
  HANDLE job = CreateJobObjectW(nullptr, nullptr); // deliberately not inheritable
  if (!job) fail(L"CreateJobObject");
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
  limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
  if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits, sizeof(limits))) fail(L"job limits");
  // Own ourselves BEFORE any target exists. Children inherit membership during
  // creation, so killing us cannot strand a suspended/unassigned target.
  if (!AssignProcessToJobObject(job, GetCurrentProcess())) fail(L"job ownership (host must allow nested jobs)");

  const intptr_t fd = _get_osfhandle(3);
  if (fd == -1) { SetLastError(ERROR_INVALID_HANDLE); fail(L"owner control pipe"); }
  HANDLE watcher = CreateThread(nullptr, 0, watchOwner, reinterpret_cast<void*>(fd), 0, nullptr);
  if (!watcher) fail(L"owner watcher");
  CloseHandle(watcher);

  // Duplicate only standard streams. The job and owner-control handles must
  // never be inherited by the target, even when a caller has other open handles.
  HANDLE streams[3]{};
  const DWORD standard[3] = { STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, STD_ERROR_HANDLE };
  for (size_t i = 0; i < 3; ++i) {
    HANDLE original = GetStdHandle(standard[i]);
    if (!original || original == INVALID_HANDLE_VALUE || !DuplicateHandle(GetCurrentProcess(), original, GetCurrentProcess(), &streams[i], 0, TRUE, DUPLICATE_SAME_ACCESS)) fail(L"standard stream duplication");
  }
  SIZE_T size = 0;
  InitializeProcThreadAttributeList(nullptr, 1, 0, &size);
  std::vector<unsigned char> storage(size);
  auto attributes = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(storage.data());
  if (!InitializeProcThreadAttributeList(attributes, 1, 0, &size)) fail(L"attribute initialization");
  if (!UpdateProcThreadAttribute(attributes, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, streams, sizeof(streams), nullptr, nullptr)) fail(L"handle inheritance");
  STARTUPINFOEXW startup{};
  startup.StartupInfo.cb = sizeof(startup);
  startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
  startup.StartupInfo.hStdInput = streams[0]; startup.StartupInfo.hStdOutput = streams[1]; startup.StartupInfo.hStdError = streams[2];
  startup.lpAttributeList = attributes;
  // SearchPath resolves native executables. .cmd/.bat are not shell-expanded.
  std::vector<wchar_t> path(32768);
  DWORD length = SearchPathW(nullptr, argv[1], L".exe", static_cast<DWORD>(path.size()), path.data(), nullptr);
  if (!length || length >= path.size()) fail(L"target executable lookup");
  std::wstring command;
  for (int i = 1; i < argc; ++i) { if (i > 1) command += L' '; command += quote(argv[i]); }
  PROCESS_INFORMATION target{};
  if (!CreateProcessW(path.data(), command.data(), nullptr, nullptr, TRUE, EXTENDED_STARTUPINFO_PRESENT | CREATE_NO_WINDOW, nullptr, nullptr, &startup.StartupInfo, &target)) fail(L"owned target startup");
  DeleteProcThreadAttributeList(attributes);
  for (HANDLE stream : streams) CloseHandle(stream);
  CloseHandle(target.hThread);
  if (WaitForSingleObject(target.hProcess, INFINITE) != WAIT_OBJECT_0) fail(L"target wait");
  DWORD code = 125;
  if (!GetExitCodeProcess(target.hProcess, &code)) fail(L"target exit status");
  CloseHandle(target.hProcess);
  // ExitProcess sets our exit status, then closes the sole job handle as part
  // of OS teardown. No descendant can keep that handle or its job alive.
  ExitProcess(code);
}
