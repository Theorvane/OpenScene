import {expect,it} from 'vitest';
import {readUsageCommand} from '../src/main/usageProcess';
it('captures bounded metadata from an actual owned process on the current desktop platform',async()=>{
  expect(await readUsageCommand(process.execPath,['-e','process.stdout.write("usage-fixture")'],5000,1024)).toBe('usage-fixture');
});
it('terminates an actual oversized metadata process without exposing its output',async()=>{
  await expect(readUsageCommand(process.execPath,['-e','process.stdout.write("x".repeat(2048));setInterval(()=>{},1000)'],5000,1024)).rejects.toThrow('Usage command unavailable.');
});
