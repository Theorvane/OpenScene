$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
if (!(Test-Path $vswhere)) { throw 'Install Visual Studio C++ Build Tools with x64 and ARM64 compilers to build the Windows process supervisor.' }
$installation = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (!$installation) { throw 'Visual Studio C++ Build Tools with x64 and ARM64 compilers are required.' }
$devcmd = Join-Path $installation 'Common7\Tools\VsDevCmd.bat'
$hostArch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
foreach ($arch in @('x64', 'arm64')) {
 foreach ($binary in @('supervisor', 'test-host')) {
  $output = Join-Path $root ".native\windows-supervisor\$arch"
  if ($binary -eq 'test-host') { $output = Join-Path $root ".native\windows-supervisor-tests\$arch" }
  New-Item -ItemType Directory -Force $output | Out-Null
  $response = Join-Path $output 'compiler.rsp'
  $source = Join-Path $root 'native\windows-process-supervisor.cpp'
  $name = 'openscene-process-supervisor'
  if ($binary -eq 'test-host') { $source = Join-Path $root 'native\windows-job-test-host.cpp'; $name = 'job-test-host' }
  $arguments = "/nologo /EHsc /std:c++17 /MT /O2 /W4 /WX /utf-8 /DUNICODE /D_UNICODE `"$source`" /Fo`"$output\$name.obj`" /Fe`"$output\$name.exe`" /link /DYNAMICBASE /NXCOMPAT"
  [System.IO.File]::WriteAllText($response, $arguments, [System.Text.Encoding]::Unicode)
  & $env:ComSpec /d /c "call `"$devcmd`" -arch=$arch -host_arch=$hostArch >nul && cl.exe @`"$response`""
  if ($LASTEXITCODE -ne 0) { throw "Windows $arch supervisor compilation failed. Install the matching C++ compiler and Windows SDK." }
 }
}
