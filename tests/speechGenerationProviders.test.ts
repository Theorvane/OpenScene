import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { speechStartSchema, OPENAI_SPEECH_VOICES } from '../src/shared/speechGeneration';
import { encodeSpeechWav, synthesizeSpeech } from '../src/main/speechGenerationProviders';
const input = { projectId: 'project', provider: 'openai_tts' as const, connectionId: 'connection', voiceId: 'marin', script: '안녕하세요.', delivery: 'calm' as const, speed: 1, approved: true as const };
it('requires exact paid consent and rejects arbitrary endpoints, keys and oversized scripts', () => {
  expect(speechStartSchema.safeParse(input).success).toBe(true);
  for (const value of [{ ...input, approved: false }, { ...input, apiKey: 'secret' }, { ...input, url: 'https://example.com' }, { ...input, script: 'x'.repeat(4001) }, { ...input, speed: 8 }]) expect(speechStartSchema.safeParse(value).success).toBe(false);
  expect(OPENAI_SPEECH_VOICES).toContain('marin');
});
it('writes bounded measured 24kHz mono PCM as a playable WAV', () => {
  const wav = encodeSpeechWav(Buffer.alloc(48000));
  expect(wav.durationMs).toBe(1000); expect(wav.bytes.toString('ascii', 0, 4)).toBe('RIFF');
  expect(wav.bytes.readUInt32LE(24)).toBe(24000); expect(wav.bytes.readUInt16LE(22)).toBe(1);
  expect(wav.bytes.readUInt32LE(40)).toBe(48000);
  expect(() => encodeSpeechWav(Buffer.alloc(0))).toThrow(); expect(() => encodeSpeechWav(Buffer.alloc(3))).toThrow();
});
class Socket extends EventEmitter {
  sent: Record<string, any>[] = []; close = vi.fn(); terminate = vi.fn();
  send(raw: string) { this.sent.push(JSON.parse(raw)); }
}
it('uses the supported Realtime session, waits for completion, and closes its socket', async () => {
  const socket = new Socket(); const connect = vi.fn(() => socket);
  const pending = synthesizeSpeech(input, 'private-key', new AbortController().signal, { connect });
  socket.emit('message', Buffer.from(JSON.stringify({ type: 'session.created' })));
  expect(socket.sent[0]).toMatchObject({ type: 'session.update', session: { model: 'gpt-realtime-2.1-mini', audio: { input: { turn_detection: null }, output: { voice: 'marin' } } } });
  socket.emit('message', Buffer.from(JSON.stringify({ type: 'session.updated' })));
  expect(socket.sent.map(message => message.type)).toEqual(['session.update', 'conversation.item.create', 'response.create']);
  socket.emit('message', Buffer.from(JSON.stringify({ type: 'response.output_audio.delta', delta: Buffer.alloc(4800).toString('base64') })));
  socket.emit('message', Buffer.from(JSON.stringify({ type: 'response.done', response: { status: 'completed' } })));
  const result = await pending; expect(result.durationMs).toBe(100); expect(socket.close).toHaveBeenCalledOnce();
  expect(connect).toHaveBeenCalledWith('wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini', expect.objectContaining({ headers: { Authorization: 'Bearer private-key' } }));
});
it('aborts incomplete Realtime output and does not retry a possibly charged request', async () => {
  const socket = new Socket(); const connect = vi.fn(() => socket); const controller = new AbortController();
  const result = synthesizeSpeech(input, 'secret', controller.signal, { connect }); controller.abort();
  await expect(result).rejects.toThrow(); expect(connect).toHaveBeenCalledOnce(); expect(socket.terminate).toHaveBeenCalled();
});
it('rejects failed terminal events without exposing provider text or publishing partial audio', async () => {
  const socket = new Socket(); const result = synthesizeSpeech(input, 'secret', new AbortController().signal, { connect: () => socket });
  socket.emit('message', Buffer.from(JSON.stringify({ type: 'error', error: { message: 'secret /private/path' } })));
  await expect(result).rejects.toThrow('OpenAI voice generation failed.');
});
it('requests ElevenLabs account voice PCM at fixed endpoint with bounded settings and no redirect', async () => {
  const fetcher = vi.fn(async (_url: string | URL | Request, _options?: RequestInit) => new Response(Buffer.alloc(4800), { headers: { 'Content-Type': 'audio/pcm' } }));
  const result = await synthesizeSpeech({ ...input, provider: 'elevenlabs', voiceId: 'voice123' }, 'eleven-secret', new AbortController().signal, { fetcher });
  expect(result.durationMs).toBe(100);
  expect(fetcher).toHaveBeenCalledWith('https://api.elevenlabs.io/v1/text-to-speech/voice123?output_format=pcm_24000', expect.objectContaining({ redirect: 'error', method: 'POST', headers: { 'Content-Type': 'application/json', 'xi-api-key': 'eleven-secret' } }));
  expect(JSON.parse(fetcher.mock.calls[0]![1]!.body as string)).toMatchObject({ text: '안녕하세요.', model_id: 'eleven_multilingual_v2', voice_settings: { speed: 1 } });
});
it('rejects ElevenLabs errors and malformed audio without retry or sensitive diagnostics', async () => {
  for (const response of [new Response('secret', { status: 401 }), new Response('{}', { headers: { 'Content-Type': 'application/json' } }), new Response(new Uint8Array(3), { headers: { 'Content-Type': 'audio/pcm' } })]) {
    const fetcher = vi.fn(async () => response);
    await expect(synthesizeSpeech({ ...input, provider: 'elevenlabs', voiceId: 'voice' }, 'secret', new AbortController().signal, { fetcher })).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledOnce();
  }
});
it.each(['failed', 'cancelled', 'incomplete'])('discards partial PCM on %s terminal status without retry', async status => {
  const socket = new Socket(); const connect=vi.fn(()=>socket);
  const pending=synthesizeSpeech(input,'key',new AbortController().signal,{connect});
  socket.emit('message',Buffer.from('{"type":"session.created"}'));socket.emit('message',Buffer.from('{"type":"session.updated"}'));
  socket.emit('message',Buffer.from(JSON.stringify({type:'response.output_audio.delta',delta:Buffer.alloc(4800).toString('base64')})));
  socket.emit('message',Buffer.from(JSON.stringify({type:'response.done',response:{status}})));
  await expect(pending).rejects.toThrow('OpenAI voice generation failed.');expect(connect).toHaveBeenCalledOnce();expect(socket.terminate).toHaveBeenCalledOnce();
});
it('rejects oversized or malformed socket events and releases the connection',async()=>{
  for(const payload of ['x'.repeat(2_000_001),JSON.stringify({type:'response.output_audio.delta',delta:'not base64'})]){
    const socket=new Socket();const pending=synthesizeSpeech(input,'key',new AbortController().signal,{connect:()=>socket});
    socket.emit('message',Buffer.from('{"type":"session.created"}'));socket.emit('message',Buffer.from('{"type":"session.updated"}'));
    socket.emit('message',Buffer.from(payload));await expect(pending).rejects.toThrow();expect(socket.terminate).toHaveBeenCalledOnce();
  }
});
it('enforces the generation deadline and terminates once without retrying',async()=>{
  vi.useFakeTimers();
  try{
    vi.spyOn(AbortSignal,'timeout').mockImplementation(ms=>{const deadline=new AbortController();setTimeout(()=>deadline.abort(),ms);return deadline.signal;});
    const socket=new Socket();const connect=vi.fn(()=>socket);const pending=synthesizeSpeech(input,'key',new AbortController().signal,{connect});
    const rejected=expect(pending).rejects.toThrow('timed out');await vi.advanceTimersByTimeAsync(180001);await rejected;
    expect(socket.terminate).toHaveBeenCalledOnce();expect(connect).toHaveBeenCalledOnce();
  }finally{vi.useRealTimers();vi.restoreAllMocks();}
});
