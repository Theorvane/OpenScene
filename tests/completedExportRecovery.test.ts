import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { ExportIpcService } from '../src/main/exportIpcService';
import { ExportJobStore } from '../src/main/exportJobStore';
import { createSymlinkOrSkip } from './helpers/symlinkCapability';

it('restores a completed export after restart from its verified path-free provenance, but refuses changed files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'openscene-export-recovery-'));
  const bytes = Buffer.from('fixed output fixture');
  const receipt = { schemaVersion: 2, projectRevision: { projectId: 'project' }, delivery: { exportedAt: '2026-11-28T00:00:00.000Z', output: { fileName: 'export.mp4', fileSizeBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') } } };
  const service = () => new ExportIpcService({ projects: { open: async () => null }, assets: { openPlaybackSource: async () => null }, jobs: new ExportJobStore(), exportsRoot: root, openPath: async () => '' });
  try {
    await writeFile(join(root, 'export.mp4'), bytes);
    await writeFile(join(root, 'export.provenance.json'), JSON.stringify(receipt));
    expect(await service().getExportJob({ jobId: 'export' })).toMatchObject({ ok: true, value: { projectId: 'project', state: { kind: 'completed', fileName: 'export.mp4' } } });
    expect(await service().openExportResult({ jobId: 'export' })).toEqual({ ok: true, value: { opened: true } });
    await writeFile(join(root, 'export.mp4'), Buffer.alloc(bytes.length, 0));
    expect(await service().getExportJob({ jobId: 'export' })).toMatchObject({ ok: false });
  } finally { await rm(root, { recursive: true, force: true }); }
});

it.for(['missing-output', 'missing-receipt', 'malformed', 'linked-receipt', 'unsafe-name', 'wrong-hash', 'wrong-size', 'invalid-project', 'interrupted'])(
  'public recovery fails closed for %s without launching an export or shell action', async (scenario, { skip }) => {
    const root = await mkdtemp(join(tmpdir(), 'openscene-recovery-refusal-'));
    const bytes = Buffer.from('bounded fixture bytes');
    const receipt = { schemaVersion: 2, projectRevision: { projectId: 'project' }, delivery: {
      exportedAt: '2026-11-28T00:00:00.000Z', output: { fileName: 'export.mp4', fileSizeBytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex') } } };
    let actions = 0;
    const unexpected = () => { actions++; throw new Error('Recovery must not execute'); };
    try {
      if (scenario !== 'missing-output') await writeFile(join(root, 'export.mp4'), bytes);
      if (scenario === 'unsafe-name') receipt.delivery.output.fileName = '../outside.mp4';
      if (scenario === 'wrong-hash') receipt.delivery.output.sha256 = '0'.repeat(64);
      if (scenario === 'wrong-size') receipt.delivery.output.fileSizeBytes++;
      if (scenario === 'invalid-project') receipt.projectRevision.projectId = '../project';
      if (scenario === 'interrupted') {
        // An unfinished record and orphaned output cannot become a completed receipt.
        await writeFile(join(root, 'export.json'), JSON.stringify({ id: 'export', state: { kind: 'running' } }));
      } else if (scenario === 'linked-receipt') {
        const outside = join(root, 'outside.json');
        await writeFile(outside, JSON.stringify(receipt));
        if (!(await createSymlinkOrSkip(outside, join(root, 'export.provenance.json'), skip))) return;
      } else if (scenario !== 'missing-receipt') {
        await writeFile(join(root, 'export.provenance.json'), scenario === 'malformed' ? '{broken' : JSON.stringify(receipt));
      }
      const service = new ExportIpcService({ projects: { open: async () => null }, assets: { openPlaybackSource: async () => null },
        jobs: new ExportJobStore(), exportsRoot: root, startProcess: unexpected, openPath: unexpected, revealPath: unexpected });
      expect(await service.getExportJob({ jobId: 'export' })).toMatchObject({ ok: false, error: { code: 'JOB_NOT_FOUND' } });
      expect(await service.openExportResult({ jobId: 'export' })).toMatchObject({ ok: false, error: { code: 'EXPORT_RESULT_UNAVAILABLE' } });
      expect(await service.revealExportResult({ jobId: 'export' })).toMatchObject({ ok: false });
      expect(actions).toBe(0);
    } finally { await rm(root, { recursive: true, force: true }); }
  }
);
