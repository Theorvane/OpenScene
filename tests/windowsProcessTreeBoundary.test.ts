import { afterEach, expect, it, vi } from 'vitest';
const launch = vi.hoisted(() => vi.fn(() => { throw new Error('unowned launch'); }));
vi.mock('node:child_process', () => ({ spawn: launch }));
vi.mock('node:fs', () => ({ existsSync: () => false }));
import { spawnProcessTree } from '../src/main/windowsProcessTree';
afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks(); });
it('fails before launch when the Windows ownership supervisor is missing', () => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32');
  expect(() => spawnProcessTree('fixture.exe', [], { stdio: ['pipe', 'pipe', 'pipe'] })).toThrow(/supervisor.*missing/i);
  expect(launch).not.toHaveBeenCalled();
});
