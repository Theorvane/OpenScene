import type { GoogleFlowCliService } from './googleFlowCli';
import type { GoogleFlowVideoModelId, GoogleFlowVideoResolution } from '../shared/googleFlow';

const FLOW_HOME = 'https://flow.google.com/';
const UUID_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;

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

export function extractFlowProjectId(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (UUID_PATTERN.test(trimmed)) return trimmed.toLowerCase();
  const normalizedUrl = flowChromeProjectUrl(trimmed);
  if (!normalizedUrl) return undefined;
  return normalizedUrl.slice(normalizedUrl.lastIndexOf('/') + 1).toLowerCase();
}

export class GoogleFlowChrome {
  constructor(private readonly cli: Pick<GoogleFlowCliService, 'login' | 'generateVideo'>) {}

  async open(): Promise<void> {
    await this.cli.login();
  }

  async generate(input: {
    projectUrl?: string;
    prompt: string;
    duration?: number;
    ratio: '16:9' | '9:16';
    model?: GoogleFlowVideoModelId;
    resolution?: GoogleFlowVideoResolution;
    referencePath?: string;
    endReferencePath?: string;
    referencePaths?: readonly string[];
    maxCredits?: number;
    directory: string;
  }, signal: AbortSignal): Promise<string> {
    const projectId = input.projectUrl ? extractFlowProjectId(input.projectUrl) : undefined;
    if (input.projectUrl && !projectId) {
      throw new Error('Enter a valid Google Flow project URL or UUID.');
    }
    const result = await this.cli.generateVideo({
      prompt: input.prompt,
      model: input.model ?? 'veo-lite',
      aspectRatio: input.ratio,
      ...(input.duration !== undefined ? { durationSeconds: input.duration } : {}),
      ...(input.resolution !== undefined ? { resolution: input.resolution } : {}),
      ...(input.referencePath ? { initialFramePath: input.referencePath } : {}),
      ...(input.endReferencePath ? { endFramePath: input.endReferencePath } : {}),
      ...(input.referencePaths?.length ? { referenceImagePaths: input.referencePaths } : {}),
      ...(projectId ? { projectId } : {}),
      ...(input.maxCredits !== undefined ? { maxCredits: input.maxCredits } : {}),
      outputDirectory: input.directory
    }, signal);
    return result.filePath;
  }
}
