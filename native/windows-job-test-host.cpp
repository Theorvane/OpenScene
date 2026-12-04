// Inert native CI harness: host + supervisor are allowed; target is forbidden.
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <string>

static std::wstring quote(const wchar_t* arg) {
  std::wstring result = L"\""; size_t slashes = 0;
  for (const wchar_t* p = arg; *p; ++p) {
    if (*p == L'\\') { ++slashes; continue; }
    result.append(*p == L'"' ? slashes * 2 + 1 : slashes, L'\\'); result += *p; slashes = 0;
  }
  result.append(slashes * 2, L'\\'); return result + L"\"";
}
int wmain(int argc, wchar_t** argv) {
  if (argc < 2) return 124;
  HANDLE job = CreateJobObjectW(nullptr, nullptr);
  if (!job) return 124;
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
  limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_ACTIVE_PROCESS;
  limits.BasicLimitInformation.ActiveProcessLimit = 2;
  if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits, sizeof(limits)) ||
      !AssignProcessToJobObject(job, GetCurrentProcess())) return 124;
  std::wstring command;
  for (int i = 1; i < argc; ++i) { if (i > 1) command += L' '; command += quote(argv[i]); }
  STARTUPINFOW startup{}; startup.cb = sizeof(startup); GetStartupInfoW(&startup);
  PROCESS_INFORMATION child{};
  if (!CreateProcessW(argv[1], command.data(), nullptr, nullptr, TRUE, CREATE_NO_WINDOW, nullptr, nullptr, &startup, &child)) return 124;
  CloseHandle(child.hThread);
  if (WaitForSingleObject(child.hProcess, 5000) != WAIT_OBJECT_0) return 124;
  DWORD code = 124; GetExitCodeProcess(child.hProcess, &code); CloseHandle(child.hProcess);
  ExitProcess(code);
}
