import { inspectFfmpegEncoders, runFfmpegPreparationProbe } from './ffmpegEncoders';

type HardwareEncoder = 'h264_nvenc' | 'h264_qsv' | 'h264_amf' | 'h264_videotoolbox';
export type H264EncodingFrame = { readonly widthPx: number; readonly heightPx: number; readonly frameRate: number };

const WINDOWS_ENCODERS: readonly HardwareEncoder[] = ['h264_nvenc', 'h264_qsv', 'h264_amf'];
const LINUX_ENCODERS: readonly HardwareEncoder[] = ['h264_nvenc', 'h264_qsv'];
const MAC_ENCODERS: readonly HardwareEncoder[] = ['h264_videotoolbox'];
const supportedCache = new Map<string, Promise<readonly string[] | null>>();

function encoderArgs(encoder: HardwareEncoder, frame: H264EncodingFrame): readonly string[] {
  const bitRateKbps = Math.round(Math.max(1500, frame.widthPx * frame.heightPx * frame.frameRate * 0.14 / 1000));
  switch (encoder) {
    case 'h264_nvenc':
      return ['-c:v', encoder, '-preset', 'p4', '-rc', 'vbr', '-cq', '20', '-b:v', '0'];
    case 'h264_qsv':
      return ['-c:v', encoder, '-global_quality', '20'];
    case 'h264_videotoolbox':
      return ['-c:v', encoder, '-allow_sw', '0', '-b:v', `${bitRateKbps}k`];
    case 'h264_amf':
      return ['-c:v', encoder, '-b:v', `${bitRateKbps}k`];
  }
}

export function selectGpuH264Encoder(executablePath: string, frame: H264EncodingFrame): Promise<readonly string[] | null> {
  const key = JSON.stringify([executablePath, frame.widthPx, frame.heightPx, frame.frameRate]);
  const cached = supportedCache.get(key);
  if (cached) return cached;
  const probe = probeEncoder(executablePath, frame);
  if (supportedCache.size >= 32) supportedCache.clear();
  supportedCache.set(key, probe);
  return probe;
}

async function probeEncoder(executablePath: string, frame: H264EncodingFrame): Promise<readonly string[] | null> {
  const candidates = process.platform === 'win32' ? WINDOWS_ENCODERS
    : process.platform === 'darwin' ? MAC_ENCODERS
      : process.platform === 'linux' ? LINUX_ENCODERS : [];
  if (candidates.length === 0) return null;
  const encoders = await inspectFfmpegEncoders(executablePath);
  for (const encoder of candidates) {
    if (!encoders.split(/\s+/u).includes(encoder)) continue;
    const args = encoderArgs(encoder, frame);
    const result = await runFfmpegPreparationProbe(executablePath, [
      '-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i',
      `color=black:size=${frame.widthPx}x${frame.heightPx}:rate=${frame.frameRate}`,
      '-frames:v', '1', ...args, '-pix_fmt', 'yuv420p', '-f', 'null', '-'
    ], 3500);
    if (result.exitCode === 0) return args;
  }
  return null;
}

export function hardwareEncodedExportArgs(args: readonly string[], encoding: readonly string[]): readonly string[] | null {
  const index = args.lastIndexOf('-c:v');
  const software = ['-c:v', 'libx264', '-preset', 'medium', '-crf', '20'];
  if (index < 0 || !software.every((value, offset) => args[index + offset] === value)) return null;
  return [...args.slice(0, index), ...encoding, ...args.slice(index + software.length)];
}
