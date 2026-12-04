const { spawnSync } = require('node:child_process');
const { existsSync, readdirSync } = require('node:fs');
const { join } = require('node:path');

function verifySupervisorResources(directory) {
  for (const arch of ['x64', 'arm64']) {
    if (!existsSync(join(directory, arch, 'openscene-process-supervisor.exe'))) {
      throw new Error(`Missing packaged ${arch} Windows process supervisor`);
    }
  }
  if (readdirSync(directory, { recursive: true }).some(name => /test-host/i.test(String(name)))) {
    throw new Error('Native test harness must not ship in application resources');
  }
}

function verifyWindowsPackage() {
  // Normal source builds still produce only out/. Existing Windows CI invokes
  // this lifecycle after the production bundle to validate actual resource copy.
  if (process.platform !== 'win32' || process.env.CI !== 'true') return;
  const env = { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' };
  delete env.CSC_LINK; delete env.CSC_KEY_PASSWORD;
  const result = spawnSync(process.execPath, [require.resolve('electron-builder/cli.js'), '--win', '--dir', '--publish', 'never'], { stdio: 'inherit', windowsHide: true, env });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Windows directory packaging failed (${result.status})`);
  verifySupervisorResources(join(process.cwd(), 'dist', 'win-unpacked', 'resources', 'native'));
}

module.exports = { verifySupervisorResources, verifyWindowsPackage };
if (require.main === module) verifyWindowsPackage();
