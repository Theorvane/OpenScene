import { runReaProcess } from './reaVideoAnalysisProcess';

export async function detectVideoSceneCuts(
  ffmpegPath: string, filePath: string, durationMs: number, signal: AbortSignal
): Promise<readonly number[]> {
  const measured = await runReaProcess(ffmpegPath, [
    '-nostdin', '-hide_banner', '-v', 'info', '-max_alloc', '67108864', '-threads', '1', '-filter_threads', '1',
    '-format_whitelist', 'mov,matroska,webm,avi,mpegts,flv,ogg', '-protocol_whitelist', 'file',
    '-i', filePath, '-t', String(durationMs / 1000), '-map', '0:v:0', '-an', '-sn', '-dn',
    '-vf', "scale=320:-2,select='gt(scene,0.35)',showinfo", '-f', 'null', '-'
  ], signal);
  return [...measured.stderr.matchAll(/pts_time:([0-9]+(?:\.[0-9]+)?)/g)]
    .map((match) => Math.round(Number(match[1]) * 1000));
}
