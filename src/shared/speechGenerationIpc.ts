// Dependency-free channel names: safe to bundle in the sandboxed preload.
export const SPEECH_SAVED_CHANNEL = 'speech:saved';
export const SPEECH_CHANNELS = { connections: 'speech:connections', configure: 'speech:configure', voices: 'speech:voices', start: 'speech:start', get: 'speech:get', cancel: 'speech:cancel', import: 'speech:import' } as const;
