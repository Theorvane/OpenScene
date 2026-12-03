import { expect, it, vi } from 'vitest';
const probe = vi.hoisted(() => vi.fn());
vi.mock('../src/main/ffmpegEncoders', () => ({ runFfmpegPreparationProbe: probe }));
import { supportsCaptionRendering } from '../src/main/ffmpegCaptionReadiness';
it('requires successful filter listing with drawtext on every platform', async () => {
  probe.mockResolvedValueOnce({ stdout: ' T. drawtext V->V Draw text', exitCode: 0 });
  expect(await supportsCaptionRendering('/ffmpeg')).toBe(true);
  expect(probe).toHaveBeenCalledWith('/ffmpeg', ['-hide_banner', '-filters']);
  probe.mockResolvedValueOnce({ stdout: 'scale', exitCode: 0 });
  expect(await supportsCaptionRendering('/ffmpeg')).toBe(false);
  probe.mockResolvedValueOnce({ stdout: 'drawtext', exitCode: 1 });
  expect(await supportsCaptionRendering('/ffmpeg')).toBe(false);
});
