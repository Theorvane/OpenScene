import { FILTER_LIST_ARGS, supportsDrawtext } from '../shared/titleFont';
import { runFfmpegPreparationProbe } from './ffmpegEncoders';

export const FFMPEG_CAPTION_UNAVAILABLE = 'FFmpeg cannot render titles or captions. Open Settings > Local Tools to install a compatible FFmpeg build.';

export const FFMPEG_CONFIGURED_CAPTION_UNAVAILABLE = 'The configured FFmpeg cannot render titles or captions. Update or remove VIDEO_TOOL_FFMPEG_PATH, then check again.';

export async function supportsCaptionRendering(executablePath: string): Promise<boolean> {
  const probe = await runFfmpegPreparationProbe(executablePath, FILTER_LIST_ARGS);
  return probe.exitCode === 0 && supportsDrawtext(probe.stdout);
}
