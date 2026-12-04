import { INACTIVE_MEDIA_GENERATION } from '../shared/productScope';
const FLOW_HOME = 'https://flow.google.com/';

export function flowChromeProjectUrl(value: string): string | undefined {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return;
    const path = url.hostname === 'flow.google.com' ? url.pathname :
      url.hostname === 'labs.google' ? url.pathname.replace(/^\/fx\/(?:[a-z]{2}(?:-[a-z]+)?\/)?tools\/flow(?=\/project\/)/iu, '') : '';
    const id = /^\/project\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/?$/iu.exec(path)?.[1];
    if (id) return new URL(`project/${id}`, FLOW_HOME).href;
  } catch { /* Invalid URL. */ }
  return undefined;
}

// Retain source/API identifiers without launching Chrome or a generation tool.
export class GoogleFlowChrome {
  constructor(_profile: string, _stateDirectory: string) {}
  async open(): Promise<void> { throw new Error(INACTIVE_MEDIA_GENERATION); }
  async generate(_input: { projectUrl: string; prompt: string; duration: number; ratio: string; referencePath?: string; directory: string }, _signal: AbortSignal): Promise<string> { throw new Error(INACTIVE_MEDIA_GENERATION); }
}
