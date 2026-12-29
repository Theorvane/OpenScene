import { SPEECH_CHANNELS, SPEECH_SAVED_CHANNEL } from '../shared/speechGeneration';
import { SpeechGenerationService } from './speechGenerationService';
import { createSpeechGenerationTools } from './speechGenerationTools';
import { areSavedProjectVersionsRelated, getSavedProjectFamily } from './projectEditFamily';
import { providerRequestUsage, readCodexQuota } from './providerUsage';
import { readLocalCliUsage } from './localCliUsage';
import { getLlmProvider } from '../shared/llmProviders';
import { discoverProviderModels } from './providerModelDiscovery';
import { app, BrowserWindow, desktopCapturer, dialog, ipcMain, nativeTheme, screen, session, shell, systemPreferences } from 'electron';
import { existsSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { join } from 'node:path';
import { registerAgentExtensions } from './agentExtensions';
import { VIDEO_GENERATION_CHANNELS } from '../shared/videoGeneration';
import { GOOGLE_FLOW_CHANNELS } from '../shared/googleFlow';
import { GENERATION_PER_CALL_APPROVAL_TOOL_NAMES } from '../shared/productScope';
import { VIDEO_GENERATION_CREDENTIAL_PREFIX, VideoGenerationService } from './videoGenerationService';
import { createHyperframesTool } from './hyperframesTool';
import { GoogleFlowCliService, type GenerationGuard } from './googleFlowCli';
import { GoogleFlowVideo } from './googleFlowVideo';
import { createSubtitleExportTool } from './subtitleExportTool';
import { registerProjectSubtitleFiles } from './projectSubtitleFiles';
import { EXTERNAL_MCP_TOOL_NAMES } from '../shared/agentExtensions';
import { registerLocalRuntimeInstaller } from './localRuntimeInstaller';
import { resolveWhisperCppRuntime } from './whisperCppAdapter';

import { IPC_CHANNELS } from '../shared/ipc';
import { ReaVideoAnalysisService } from './reaVideoAnalysisService';
import { registerReaAnalysisIpc } from './reaVideoAnalysisIpc';
import { createCozyStudioTool, startCozyStudio } from './cozyStudio';
import { PRODUCTION_ASSET_CHANNELS } from '../shared/productionAssets';
import { createProductionAssetService } from './productionAssets';
import { COMFY_SHOT_CHANNELS } from '../shared/comfyShot';
import { ComfyShotService } from './comfyShotService';
import { ReaGenerationJobStore } from './reaGenerationJobStore';
import { ReaGenerationService } from './reaGenerationService';
import { registerReaGenerationIpc } from './reaGenerationIpc';
import { REA_VIDEO_CREDENTIAL_SLOT } from '../shared/reaGenerationApi';
import { ReaGenerationResultService } from './reaGenerationResultService';
import { resolveGenerationReference } from './reaGenerationReference';
import { MinimaxPaygVideoTransport } from './minimaxVideoTransport';
import { MinimaxVideoAdapter } from './minimaxVideoAdapter';
import { captureGenerationSourceIdentity, ReaGenerationSubmission } from './reaGenerationSubmission';
import { REA_GENERATION_POLICY, type ReaGenerationPlan } from '../shared/reaGeneration';
import { ReaGenerationRunner } from './reaGenerationRunner';
import type { AppSettings, CaptureSource } from '../shared/models';
import { SourceCatalog, type RawCaptureSource } from '../shared/sourceCatalog';
import type { MediaKind } from '../shared/timelineTypes';
import { installApplicationMenu, windowControlsOverlay } from './applicationMenu';
import { readTitleFontData } from './titleFontData';
import { executeRegisteredEditorTool } from './mcpToolDispatch';
import { AssetLibraryStore } from './assetLibraryStore';
import { registerAudioDetachIpcHandler } from './audioDetachIpcHandlers';
import { AudioDetachService } from './audioDetachService';
import { registerCaptureIpcHandlers } from './captureIpcHandlers';
import { registerExportIpcHandlers } from './exportIpcHandlers';
import { ExportIpcService } from './exportIpcService';
import { ExportJobStore } from './exportJobStore';
import { PUBLISH_CHANNELS } from '../shared/publishing';
import { createPublishingService, PUBLISH_CREDENTIAL_PREFIX } from './publishingService';
import { fail, ok } from './ipcResponses';
import { resolvePreloadScriptPath } from './preloadPath';
import { ProjectLocationRegistry } from './projectLocations';
import { ProjectStore } from './projectStore';
import { RecordingFileStore } from './recordingStore';
import { registerResultAssetImportHandlers } from './resultAssetImportHandlers';
import { ResultAssetImportService } from './resultAssetImportService';
import { registerTimelineAssetProtocol, registerTimelineAssetScheme } from './timelineAssetProtocol';
import { registerTimelineIpcHandlers } from './timelineIpcHandlers';
import { TimelineIpcService } from './timelineIpcService';
import { setupUpdater } from './updater';
import { registerUpdaterIpcHandlers } from './updaterIpcHandlers';
import { promptForUpdate, promptForUpdateState } from './updaterPrompt';

import { buildAgentChatGraph } from './agentChatGraph';
import { AgentChatHistoryStore } from './agentChatHistoryStore';
import { registerAgentChatIpcHandlers } from './agentChatIpcHandlers';
import { registerLocalChatRuntimeSetup } from './localChatRuntimeSetup';
import { createAgentChatModel } from './agentChatModel';
import { AgentChatSessionManager } from './agentChatSession';
import { localProcesses } from './localProcesses';
import { AGENT_CHAT_SPEND_TOOL_NAMES, agentChatMutatingToolNames, createAgentChatTools } from './agentChatTools';
import { ChatGptCodexAdapter } from './chatGptCodexAdapter';
import { ChatGptOAuthService } from './chatGptOAuthService';
import { CredentialStore } from './credentialStore';
import { createJevService, registerJevCredentialIpc } from './jevCredentialService';
import { JevConfigStore } from './jevConfigStore';
import { registerJevConfigIpc } from './jevConfigIpc';
import { LlmExecutionAdapter } from './llmAdapter';
import { LlmPromptRouter } from './llmPromptRouter';
import { getOpenVideoMcpDefinition, OpenVideoMcpServer } from './openVideoMcpServer';
import { registerChatGptOAuthIpcHandlers } from './registerChatGptOAuthIpcHandlers';
import { registerLlmPromptIpcHandler } from './registerLlmPromptIpcHandler';
import { registerTranscriptionIpcHandlers } from './transcriptionIpcHandlers';
import { TranscriptionService } from './transcriptionService';
import { ShortsService } from './shortsService';
import { createShortsCandidateProvider } from './shortsCandidateProvider';
import { discoverFfmpeg } from './ffmpegDiscovery';
import { selectGpuH264Encoder } from './ffmpegHardwareEncoding';
import { discoverOllama } from './ollamaDiscovery';
import { measureExportedFile } from './exportMeasurement';
import { detectVideoSceneCuts } from './videoSceneDetection';
import { ReaProcessError } from './reaVideoAnalysisProcess';

try {
  // Node loads the developer's local .env without bundling its secrets into
  // renderer code. Packaged installs normally have no such file and simply use
  // environment variables supplied by their launcher.
  if (!app.isPackaged) process.loadEnvFile(join(process.cwd(), '.env'));
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
    console.warn('[OpenScene] Local .env could not be loaded:', error instanceof Error ? error.message : 'unknown error');
  }
}

registerTimelineAssetScheme();

const sourceCatalog = new SourceCatalog();
const recordingStore = new RecordingFileStore(resolveRecordingsDirectory());
const projectLocations = new ProjectLocationRegistry(join(app.getPath('userData'), 'project-locations.json'));
const projectStore = new ProjectStore(join(app.getPath('userData'), 'projects'), projectLocations);
const assetLibraryStore = new AssetLibraryStore(join(app.getPath('userData'), 'projects'), projectStore);
let reaAnalysisWindow: BrowserWindow | null = null;

type DirectGenerationRequest = {
  readonly projectId: string;
  readonly provider: string;
  readonly model: string;
  readonly input: string;
  readonly transmission: string;
  readonly cost: string;
};

/** Main-owned per-invocation consent for direct UI provider calls. */
async function confirmDirectGeneration(request: DirectGenerationRequest): Promise<boolean | GenerationGuard> {
  const workspaceWindow = reaAnalysisWindow;
  if (!workspaceWindow || workspaceWindow.isDestroyed()) return false;
  const workspaceContents = workspaceWindow.webContents;
  const workspaceFrame = workspaceContents.mainFrame;
  const workspaceFrameUrl = typeof workspaceFrame?.url === 'string' ? workspaceFrame.url : undefined;
  const workspaceIsCurrent = (): boolean => {
    if (reaAnalysisWindow !== workspaceWindow) return false;
    if (workspaceWindow.isDestroyed() || workspaceContents.isDestroyed()) return false;
    if (workspaceWindow.webContents !== workspaceContents || workspaceContents.mainFrame !== workspaceFrame) return false;
    const frame = workspaceFrame as { isDestroyed?: () => boolean; url?: string };
    if (typeof frame.isDestroyed === 'function' && frame.isDestroyed()) return false;
    if (workspaceFrameUrl !== undefined && frame.url !== workspaceFrameUrl) return false;
    return true;
  };
  const assertWorkspaceActive = async (): Promise<boolean> => {
    if (!workspaceIsCurrent()) return false;
    const current = await projectStore.open(request.projectId).catch(() => null);
    return current !== null && workspaceIsCurrent();
  };
  if (!workspaceIsCurrent()) return false;
  const project = await projectStore.open(request.projectId).catch(() => null);
  if (!project || !workspaceIsCurrent()) return false;
  const result = await dialog.showMessageBox(workspaceWindow, {
    type: 'warning',
    title: 'Confirm provider generation',
    message: `${request.provider} · ${request.model}`,
    detail: [
      `Project: ${project.name} (${project.id})`,
      `Provider: ${request.provider}`,
      `Model: ${request.model}`,
      `Input: ${request.input}`,
      `Transmission: ${request.transmission}`,
      `Cost: ${request.cost}`
    ].join('\n'),
    buttons: ['Cancel', 'Generate'],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  }).catch(() => ({ response: 0 }));
  if (!workspaceIsCurrent() || result.response !== 1) return false;
  const reopened = await projectStore.open(request.projectId).catch(() => null);
  if (!reopened || !workspaceIsCurrent()) return false;
  return Object.assign(assertWorkspaceActive, { workspaceIsCurrent });
}
const reaAnalysis = new ReaVideoAnalysisService(async ({ projectId, assetId }) => {
  const asset = await projectStore.getAsset(projectId, assetId);
  const source = await assetLibraryStore.getPlaybackSource(projectId, assetId);
  if (!asset || !source) throw new Error('Imported source unavailable.');
  return { kind: asset.kind, path: source.filePath };
});
const audioDetachService = new AudioDetachService({ projects: projectStore, assets: assetLibraryStore });
const exportJobStore = new ExportJobStore();
const credentialStore = new CredentialStore(app.getPath('userData'));
// No user preference can enable this gate. Provider calls require a separate reviewed decision.
const generationExecutionAllowed = () => REA_GENERATION_POLICY.paidExecutionAllowed;
const reaVideoAdapter = new MinimaxVideoAdapter(new MinimaxPaygVideoTransport(generationExecutionAllowed,
  () => credentialStore.getCredentialValue(REA_VIDEO_CREDENTIAL_SLOT)), generationExecutionAllowed);
const reaGenerationJobs = new ReaGenerationJobStore(join(app.getPath('userData'), 'rea-generation'), reaVideoAdapter);
const generationFfmpeg = async () => { const ffmpeg = await discoverFfmpeg(); if (ffmpeg.kind === 'unavailable') throw new Error('FFMPEG_UNAVAILABLE'); return ffmpeg.executablePath; };
const generationSourceIdentity = async (plan: ReaGenerationPlan) => captureGenerationSourceIdentity(assetLibraryStore, await generationFfmpeg(), plan);
const reaGenerationSubmission = new ReaGenerationSubmission(generationExecutionAllowed, reaGenerationJobs, generationSourceIdentity, async plan => {
  if (!plan.referenceImage) return undefined;
  return (await resolveGenerationReference(assetLibraryStore, join(app.getPath('userData'), 'rea-generation-images'), await generationFfmpeg(), plan.projectId, plan.referenceImage.assetId)).bytes;
});
const reaGenerationResults = new ReaGenerationResultService(join(app.getPath('userData'), 'rea-generation-results'), async () => {
  const ffmpeg = await discoverFfmpeg(); if (ffmpeg.kind === 'unavailable') throw new Error('FFMPEG_UNAVAILABLE'); return ffmpeg.executablePath;
}, assetLibraryStore);
const reaGenerationObserver = new ReaGenerationRunner(reaGenerationJobs, reaVideoAdapter, reaGenerationResults, generationExecutionAllowed);
const reaGeneration = new ReaGenerationService(credentialStore, reaGenerationJobs, async (projectId, assetId) => {
  const asset = await projectStore.getAsset(projectId, assetId);
  return asset?.kind === 'video' && await assetLibraryStore.getPlaybackSource(projectId, assetId) !== null;
}, reaGenerationResults, async (projectId, trackId) => Boolean((await projectStore.open(projectId))?.timeline.tracks.some(t => t.id === trackId && t.kind === 'video')), async (projectId, assetId) => {
  const ffmpeg = await discoverFfmpeg(); if (ffmpeg.kind === 'unavailable') throw new Error('FFMPEG_UNAVAILABLE');
  return (await resolveGenerationReference(assetLibraryStore, join(app.getPath('userData'), 'rea-generation-images'), ffmpeg.executablePath, projectId, assetId)).reference;
}, reaGenerationSubmission, generationSourceIdentity, reaGenerationObserver);
const jevService = createJevService({ store: credentialStore });
const jevConfigStore = new JevConfigStore(app.getPath('userData'));
let jevCredentialWindow: BrowserWindow | null = null;
const updaterController = setupUpdater();
const updaterPromptIo = {
  showMessageBox: (input: Parameters<typeof dialog.showMessageBox>[0]) => dialog.showMessageBox(input),
  openExternal: (url: string) => shell.openExternal(url)
};
const chatGptOAuthService = new ChatGptOAuthService(app.getPath('userData'));
const llmExecutionAdapter = new LlmExecutionAdapter(credentialStore);
const llmPromptRouter = new LlmPromptRouter({
  apiKeyAdapter: llmExecutionAdapter,
  chatGptAdapter: new ChatGptCodexAdapter({ oauthService: chatGptOAuthService })
});
const timelineIpcService = new TimelineIpcService({
  projects: projectStore,
  assets: assetLibraryStore,
  selectMediaFiles: ({ acceptedKinds, extensions }) => dialog.showOpenDialog({
    properties: ['openFile', 'multiSelections'],
    filters: dialogFilters(acceptedKinds, extensions)
  }),
  selectProjectDirectory: () => dialog.showOpenDialog({
    title: 'Choose a project folder',
    properties: ['openDirectory', 'createDirectory']
  })
});
const transcriptionService = new TranscriptionService({
  resolveRuntime: async () => {
    const installed = await resolveWhisperCppRuntime({ workingDirectory: app.getPath('userData') });
    return installed.status.ready ? installed : resolveWhisperCppRuntime();
  },
  getAsset: (projectId, assetId) => projectStore.getAsset(projectId, assetId),
  openAsset: (projectId, assetId) => timelineIpcService.openAssetPlaybackSource(projectId, assetId)
});
const resultAssetImportService = new ResultAssetImportService({
  assets: assetLibraryStore,
  resolveRecordingSource: (sessionId) => {
    const result = recordingStore.getResult(sessionId);
    return result === null
      ? null
      : { sourcePath: result.outputPath, displayName: result.fileName, kind: 'video', mimeType: 'video/webm' };
  }
});
const exportIpcService = new ExportIpcService({
  selectGpuEncoder: selectGpuH264Encoder,
  projects: projectStore,
  assets: assetLibraryStore,
  jobs: exportJobStore,
  exportsRoot: join(app.getPath('userData'), 'exports'),
  openPath: (path) => shell.openPath(path),
  revealPath: (path) => shell.showItemInFolder(path)
});

const publishingService = createPublishingService(credentialStore, exportIpcService, url => shell.openExternal(url), async name => {
  const options = { defaultPath: name, filters: [{ name: 'MP4 video', extensions: ['mp4'] }] };
  const result = reaAnalysisWindow && !reaAnalysisWindow.isDestroyed()
    ? await dialog.showSaveDialog(reaAnalysisWindow, options) : await dialog.showSaveDialog(options);
  return result.canceled ? undefined : result.filePath;
});

function notifyProjectTimelineChanged(projectId: string): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.webContents.isDestroyed()) window.webContents.send(IPC_CHANNELS.projectTimelineChanged, { projectId });
  }
}

const googleFlowCli = new GoogleFlowCliService(join(app.getPath('userData'), 'google-flow-settings.json'));
const productionAssets = createProductionAssetService(projectStore, assetLibraryStore,
  join(__dirname, process.env.ELECTRON_RENDERER_URL ? '../../public/shot-references' : '../renderer/shot-references'),
  () => credentialStore.getCredentialValue('geminiApiKey'), googleFlowCli, confirmDirectGeneration);
const speechGeneration = new SpeechGenerationService(join(app.getPath('userData'), 'speech-previews'), projectStore, assetLibraryStore, credentialStore, (projectId, asset) => {
  for (const window of BrowserWindow.getAllWindows()) if (!window.webContents.isDestroyed()) window.webContents.send(SPEECH_SAVED_CHANNEL, { projectId, asset });
}, { confirmGeneration: confirmDirectGeneration });
const videoGeneration = new VideoGenerationService(credentialStore, assetLibraryStore, undefined, undefined, googleFlowCli, confirmDirectGeneration);
const comfyShots = new ComfyShotService(projectStore, assetLibraryStore, async () => {
  const ffmpeg = await discoverFfmpeg();
  if (ffmpeg.kind === 'unavailable') throw new Error('Install FFmpeg and FFprobe in Settings to import a generated shot.');
  return ffmpeg.executablePath;
}, notifyProjectTimelineChanged, undefined, undefined, videoGeneration);

const shortsService = new ShortsService({
  projects: projectStore, assets: assetLibraryStore, exports: exportIpcService, transcription: transcriptionService,
  onChildSaved: notifyProjectTimelineChanged,
  jobsDirectory: join(app.getPath('userData'), 'shorts-jobs'),
  providerFor: input => createShortsCandidateProvider(createAgentChatModel([], credentialStore, chatGptOAuthService)({
    modelId: input.modelId, openAiAuthMode: input.openAiAuthMode, ollamaBaseUrl: input.ollamaBaseUrl, reasoningEffort: input.reasoningEffort
  })),
  measureSource: async (projectId, assetId) => {
    const ffmpeg = await discoverFfmpeg();
    if (ffmpeg.kind === 'unavailable') throw new Error('Source inspection requires configured FFmpeg and FFprobe.');
    const source = await assetLibraryStore.openPlaybackSource(projectId, assetId);
    if (!source) throw new Error('The local source is unavailable.');
    try {
      const measured = await measureExportedFile({ ffmpegPath: ffmpeg.executablePath, filePath: source.filePath });
      if (!measured) throw new Error('Source inspection requires FFprobe beside FFmpeg.');
      return { durationMs: measured.durationMs, width: measured.widthPx, height: measured.heightPx, hasSoundTrack: measured.hasSoundTrack };
    } finally { await source.file.close(); }
  },
  detectSceneCuts: async (projectId, assetId, durationMs, signal) => {
    const ffmpeg = await discoverFfmpeg();
    if (ffmpeg.kind === 'unavailable') throw new ReaProcessError('runtime-unavailable');
    const source = await assetLibraryStore.openPlaybackSource(projectId, assetId);
    if (!source) throw new ReaProcessError('invalid-media');
    try {
      return await detectVideoSceneCuts(ffmpeg.executablePath, source.filePath, durationMs, signal);
    } finally {
      await source.file.close();
    }
  }
});

function resolveRecordingsDirectory(): string {
  const override = process.env.VIDEO_TOOL_RECORDINGS_DIR;
  if (typeof override === 'string' && override.trim().length > 0) {
    return override;
  }

  return join(app.getPath('userData'), 'recordings');
}

function dialogFilters(acceptedKinds: readonly MediaKind[] | undefined, extensions: readonly string[]): Electron.FileFilter[] {
  if (acceptedKinds?.length === 1 && acceptedKinds[0] === 'image') {
    return [{ name: 'Images', extensions: [...extensions] }];
  }
  if (acceptedKinds?.length === 1 && acceptedKinds[0] === 'audio') {
    return [{ name: 'Audio', extensions: [...extensions] }];
  }
  if (acceptedKinds?.length === 1 && acceptedKinds[0] === 'video') {
    return [{ name: 'Video', extensions: [...extensions] }];
  }
  return [{ name: 'Media', extensions: [...extensions] }];
}

function getScreenPermissionStatus(): string {
  if (process.platform !== 'darwin') {
    return 'not-required-by-platform';
  }

  return systemPreferences.getMediaAccessStatus('screen');
}

/**
 * Application identity set in code rather than inferred from package metadata.
 * macOS reads the application-menu title from the running bundle, so a dev run
 * still shows Electron; this is what a packaged build and the About panel use.
 */
const APP_NAME = 'OpenScene';
let activeAgentChatSessions: AgentChatSessionManager | null = null;
/** Window icon for platforms that take one; macOS uses the bundle icon. */
function appIconPath(): string | undefined {
  const iconPath = app.isPackaged
    ? join(process.resourcesPath, 'icon.png')
    : join(__dirname, '../../resources/icon.png');
  return existsSync(iconPath) ? iconPath : undefined;
}

function createWindow(): void {
  const mainWindow = new BrowserWindow({
    width: 1220,
    height: 820,
    minWidth: 980,
    minHeight: 680,
    title: APP_NAME,
    ...(appIconPath() === undefined ? {} : { icon: appIconPath() as string }),
    backgroundColor: '#10100f',
    show: false,
    // Keep platform caption controls and let the renderer draw the title bar around them.
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 14, y: 12 } }
      : { titleBarStyle: 'hidden' as const, titleBarOverlay: windowControlsOverlay(nativeTheme.shouldUseDarkColors ? 'dark' : 'light') }),
    webPreferences: {
      preload: resolvePreloadScriptPath(__dirname),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false
    }
  });
  reaAnalysisWindow = mainWindow;
  mainWindow.once('closed', () => { if (reaAnalysisWindow === mainWindow) reaAnalysisWindow = null; });
  mainWindow.once('ready-to-show', () => {
    jevCredentialWindow = mainWindow;
    mainWindow.once('closed', () => {
      if (jevCredentialWindow === mainWindow) jevCredentialWindow = null;
    });
    mainWindow.show();
  });

  mainWindow.on('restore', () => {
    mainWindow.webContents.invalidate();
  });

  // Keep native accelerators registered while the renderer draws the window menu.
  if (process.platform !== 'darwin') mainWindow.setMenuBarVisibility(false);

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });
  mainWindow.webContents.on('console-message', (details) => {
    if (details.level !== 'warning' && details.level !== 'error') return;
    const log = details.level === 'error' ? console.error : console.warn;
    log(`[OpenScene][Renderer] console.${details.level} ${JSON.stringify({
      message: details.message,
      source: details.sourceId,
      line: details.lineNumber
    })}`);
  });
  mainWindow.webContents.on('preload-error', (_event, preloadPath, error) => {
    console.error(`[OpenScene][Renderer] preload.failed ${JSON.stringify({ preloadPath, error: error.message })}`);
  });
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame) return;
    console.error(`[OpenScene][Renderer] load.failed ${JSON.stringify({ errorCode, errorDescription, url: validatedURL })}`);
  });
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error(`[OpenScene][Renderer] process.gone ${JSON.stringify({ reason: details.reason, exitCode: details.exitCode })}`);
  });

  const devServerUrl = process.env.ELECTRON_RENDERER_URL;
  if (typeof devServerUrl === 'string' && devServerUrl.length > 0) {
    void mainWindow.loadURL(devServerUrl);
    return;
  }

  void mainWindow.loadFile(join(__dirname, '../renderer/index.html'));
}

async function listWindowSources(): Promise<CaptureSource[]> {
  const electronSources = await desktopCapturer.getSources({
    types: ['window'],
    thumbnailSize: { width: 360, height: 220 },
    fetchWindowIcons: true
  });

  const rawSources: RawCaptureSource[] = electronSources.map((source) => {
    const rawSource: RawCaptureSource = {
      id: source.id,
      name: source.name,
      thumbnailDataUrl: source.thumbnail.toDataURL()
    };

    if (typeof source.display_id === 'string' && source.display_id.length > 0) {
      rawSource.displayId = source.display_id;
    }

    return rawSource;
  });

  return sourceCatalog.refresh(rawSources);
}

async function isSourceStillAvailable(sourceId: string): Promise<boolean> {
  const electronSources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 1, height: 1 } });
  return electronSources.some((source) => source.id === sourceId);
}

function installDisplayMediaHandler(): void {
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    void (async () => {
      if (!request.videoRequested || request.audioRequested) {
        callback({});
        return;
      }

      const selectedSource = sourceCatalog.getSelected();
      if (selectedSource === null) {
        callback({});
        return;
      }

      const electronSources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 1, height: 1 } });
      const matchingSource = electronSources.find((source) => source.id === selectedSource.id);
      if (matchingSource === undefined) {
        sourceCatalog.clearSelected();
        callback({});
        return;
      }

      callback({ video: matchingSource });
    })().catch((error: unknown) => {
      console.error('Display media request failed:', error);
      callback({});
    });
  });
}

async function installIpcHandlers(): Promise<void> {
  ipcMain.handle(IPC_CHANNELS.getTitleFontData, (_event, input: unknown) => readTitleFontData(input));
  registerCaptureIpcHandlers({
    ipcMain,
    shell,
    sourceCatalog,
    recordingStore,
    getSettings: (): AppSettings => ({
      recordingsPath: recordingStore.directory,
      screenPermission: getScreenPermissionStatus(),
      platform: process.platform
    }),
    listWindowSources,
    isSourceStillAvailable
  });
  registerTimelineIpcHandlers(ipcMain, timelineIpcService);
  registerAudioDetachIpcHandler(ipcMain, audioDetachService);
  registerTranscriptionIpcHandlers(ipcMain, transcriptionService);
  registerLocalRuntimeInstaller(ipcMain, app.isPackaged ? process.resourcesPath : app.getAppPath(),
    app.getPath('userData'), () => transcriptionService.runtimeStatus());
  registerResultAssetImportHandlers(ipcMain, resultAssetImportService);
  registerUpdaterIpcHandlers(ipcMain, {
    controller: updaterController,
    currentVersion: app.getVersion(),
    listWindows: () => BrowserWindow.getAllWindows()
  });
  registerExportIpcHandlers(ipcMain, exportIpcService);
  const isWorkspaceSender = (event: Electron.IpcMainInvokeEvent): boolean => reaAnalysisWindow !== null
    && !reaAnalysisWindow.isDestroyed() && event.sender === reaAnalysisWindow.webContents && event.senderFrame === event.sender.mainFrame;
  ipcMain.handle(PUBLISH_CHANNELS.accounts, event => isWorkspaceSender(event) ? publishingService.accounts() : fail('PERMISSION_DENIED', 'Untrusted publishing request.'));
  for (const action of ['connect', 'disconnect', 'upload', 'saveFile'] as const) {
    ipcMain.handle(PUBLISH_CHANNELS[action], (event, payload: unknown) => isWorkspaceSender(event)
      ? publishingService[action](payload) : fail('PERMISSION_DENIED', 'Untrusted publishing request.'));
  }
  registerReaAnalysisIpc({ service: reaAnalysis, ipcMain, getOwnWindow: () => reaAnalysisWindow });
  registerReaGenerationIpc({ service: reaGeneration, ipcMain, getOwnWindow: () => reaAnalysisWindow });
  ipcMain.handle(PRODUCTION_ASSET_CHANNELS.importReference, (_event, payload: unknown) => productionAssets.importReference(payload));
  ipcMain.handle(PRODUCTION_ASSET_CHANNELS.generateImage, (event, payload: unknown) => {
    if (reaAnalysisWindow === null || reaAnalysisWindow.isDestroyed() ||
      event.sender !== reaAnalysisWindow.webContents || event.senderFrame !== event.sender.mainFrame) {
      return fail('INVALID_INPUT', 'Open the OpenScene workspace to generate a reference image.');
    }
    return productionAssets.generateImage(payload);
  });
  for (const action of Object.keys(SPEECH_CHANNELS) as (keyof typeof SPEECH_CHANNELS)[]) {
    ipcMain.handle(SPEECH_CHANNELS[action], (event, payload: unknown) => isWorkspaceSender(event)
      ? action === 'connections' ? speechGeneration.connections() : speechGeneration[action](payload)
      : fail('PERMISSION_DENIED', 'Untrusted speech request.'));
  }
  ipcMain.handle(VIDEO_GENERATION_CHANNELS.providers, event => isWorkspaceSender(event)
    ? videoGeneration.connections() : fail('PERMISSION_DENIED', 'Untrusted generation request.'));
  ipcMain.handle(VIDEO_GENERATION_CHANNELS.configure, (event, payload: unknown) => isWorkspaceSender(event)
    ? videoGeneration.configure(payload) : fail('PERMISSION_DENIED', 'Untrusted generation request.'));
  ipcMain.handle(GOOGLE_FLOW_CHANNELS.status, async event => {
    if (!isWorkspaceSender(event)) return fail('PERMISSION_DENIED', 'Untrusted Google Flow request.');
    try { return ok(await googleFlowCli.getStatus({ checkCredits: true })); }
    catch (error) { return fail('UNKNOWN_ERROR', error instanceof Error ? error.message : 'Could not check Google Flow status.'); }
  });
  ipcMain.handle(GOOGLE_FLOW_CHANNELS.install, async event => {
    if (!isWorkspaceSender(event)) return fail('PERMISSION_DENIED', 'Untrusted Google Flow request.');
    try { return ok(await googleFlowCli.install()); }
    catch (error) { return fail('UNKNOWN_ERROR', error instanceof Error ? error.message : 'Could not install gflow-cli.'); }
  });
  ipcMain.handle(GOOGLE_FLOW_CHANNELS.login, async event => {
    if (!isWorkspaceSender(event)) return fail('PERMISSION_DENIED', 'Untrusted Google Flow request.');
    try { return ok(await googleFlowCli.login()); }
    catch (error) { return fail('UNKNOWN_ERROR', error instanceof Error ? error.message : 'Google Flow sign-in did not complete.'); }
  });
  ipcMain.handle(GOOGLE_FLOW_CHANNELS.updateSettings, async (event, payload: unknown) => {
    if (!isWorkspaceSender(event)) return fail('PERMISSION_DENIED', 'Untrusted Google Flow request.');
    try {
      await googleFlowCli.updateSettings(payload);
      return ok(await googleFlowCli.getStatus({ checkCredits: true }));
    } catch (error) {
      return fail('INVALID_INPUT', error instanceof Error ? error.message : 'Could not save Google Flow settings.');
    }
  });
  ipcMain.handle(IPC_CHANNELS.openGoogleFlowChrome, async event => {
    if (!isWorkspaceSender(event)) return fail('PERMISSION_DENIED', 'Untrusted Google Flow request.');
    try {
      await googleFlowCli.login();
      return ok(true);
    } catch (error) {
      return fail('UNKNOWN_ERROR', error instanceof Error ? error.message : 'Google Flow Chrome sign-in could not be opened.');
    }
  });
  ipcMain.handle(COMFY_SHOT_CHANNELS.start, (event, payload: unknown) => isWorkspaceSender(event)
    ? comfyShots.start(payload) : fail('PERMISSION_DENIED', 'Untrusted generation request.'));
  ipcMain.handle(COMFY_SHOT_CHANNELS.get, (_event, payload: unknown) => comfyShots.get(payload));
  ipcMain.handle(COMFY_SHOT_CHANNELS.list, (_event, payload: unknown) => comfyShots.list(payload));
  ipcMain.handle(COMFY_SHOT_CHANNELS.openCozyClay, async () => {
    try {
      return ok({ url: await startCozyStudio(join(app.getPath('userData'), 'cozy-studio')) });
    } catch (error) {
      return fail('UNKNOWN_ERROR', error instanceof Error ? error.message : 'CozyClay could not start.');
    }
  });
  ipcMain.handle(COMFY_SHOT_CHANNELS.cancel, (_event, payload: unknown) => comfyShots.cancel(payload));
  ipcMain.handle(IPC_CHANNELS.shortsStart, (_event, payload: unknown) => shortsService.start(payload));
  ipcMain.handle(IPC_CHANNELS.ollamaDiscover, (_event, payload: unknown) => discoverOllama(payload));
  ipcMain.handle(IPC_CHANNELS.shortsGet, (_event, payload: unknown) => shortsService.get(payload));
  ipcMain.handle(IPC_CHANNELS.shortsList, (_event, payload: unknown) => shortsService.list(payload));
  ipcMain.handle(IPC_CHANNELS.shortsCancel, (_event, payload: unknown) => shortsService.cancel(payload));
  ipcMain.handle(IPC_CHANNELS.shortsMaterialize, (_event, payload: unknown) => shortsService.materialize(payload));
  ipcMain.handle(IPC_CHANNELS.shortsExport, (_event, payload: unknown) => shortsService.export(payload));
  ipcMain.handle(IPC_CHANNELS.getProviderUsage, async (event, payload: unknown) => {
    if (reaAnalysisWindow === null || reaAnalysisWindow.isDestroyed() || event.sender !== reaAnalysisWindow.webContents ||
      event.senderFrame !== reaAnalysisWindow.webContents.mainFrame) return fail('INVALID_INPUT', 'Untrusted usage request.');
    if (payload !== undefined) return fail('INVALID_INPUT', 'Usage reads do not accept a payload.');
    try {
      const connected = (await chatGptOAuthService.getStatus()).kind === 'connected';
      const [codex, cliUsage] = await Promise.all([connected ? readCodexQuota(chatGptOAuthService) : null, readLocalCliUsage()]);
      return ok({ codex, ...cliUsage, recentRequests: providerRequestUsage.snapshot() });
    } catch { return fail('UNKNOWN_ERROR', 'Provider usage is unavailable.'); }
  });
  registerChatGptOAuthIpcHandlers({
    service: {
      getStatus: () => chatGptOAuthService.getStatus(),
      startDeviceAuthorization: () => { providerRequestUsage.invalidate(); return chatGptOAuthService.startDeviceAuthorization(); },
      cancelAuthorization: () => chatGptOAuthService.cancelAuthorization(),
      logout: () => { providerRequestUsage.invalidate(); return chatGptOAuthService.logout(); }
    },
    openDeviceAuthorizationPage: (url) => shell.openExternal(url),
    registerHandler: (channel, handler) => ipcMain.handle(channel, (_event, payload: unknown) => handler(payload))
  });
  registerLlmPromptIpcHandler({
    router: llmPromptRouter,
    registerHandler: (channel, handler) => ipcMain.handle(channel, (_event, payload: unknown) => handler(payload))
  });

  registerJevCredentialIpc({ ipcMain, getOwnWindow: () => jevCredentialWindow, service: jevService });
  registerJevConfigIpc({ ipcMain, getOwnWindow: () => jevCredentialWindow, store: jevConfigStore });

  ipcMain.handle(IPC_CHANNELS.getProviderCredentials, async () => {
    try {
      const status = await credentialStore.getCredentialStatus();
      delete status[REA_VIDEO_CREDENTIAL_SLOT];
      for (const key of Object.keys(status)) {
        if (key.startsWith(PUBLISH_CREDENTIAL_PREFIX) || key.startsWith(VIDEO_GENERATION_CREDENTIAL_PREFIX)) delete status[key];
      }
      return ok(status);
    } catch (err) {
      return fail('UNKNOWN_ERROR', err instanceof Error ? err.message : 'Failed to retrieve credential status');
    }
  });

  ipcMain.handle(IPC_CHANNELS.setProviderCredential, async (_event, provider: any, apiKey: string) => {
    if (typeof provider !== 'string') return fail('INVALID_INPUT', 'Invalid credential provider.');
    if (provider.startsWith(VIDEO_GENERATION_CREDENTIAL_PREFIX)) return fail('PERMISSION_DENIED', 'Use video generation connection operations.');
    if (provider.startsWith(PUBLISH_CREDENTIAL_PREFIX)) return fail('PERMISSION_DENIED', 'Use publishing account operations.');
    if (provider.startsWith('@accounts/')) return fail('PERMISSION_DENIED', 'Use provider account operations.');
    if (provider === REA_VIDEO_CREDENTIAL_SLOT) return fail('PERMISSION_DENIED', 'Use the dedicated video credential operation.');
    if (provider === 'typesafe-jev') return fail('PERMISSION_DENIED', 'Use the dedicated Jev credential operation.');
    try {
      providerRequestUsage.invalidate();
      await credentialStore.setCredential(provider, apiKey);
      return ok({ updated: true });
    } catch (err) {
      return fail('UNKNOWN_ERROR', err instanceof Error ? err.message : 'Failed to save credential');
    }
  });

  ipcMain.handle(IPC_CHANNELS.providerAccounts, async (_event, providerId: unknown, action: unknown) => {
    if (typeof providerId !== 'string' || !action || typeof action !== 'object' || !('kind' in action)) {
      return fail('INVALID_INPUT', 'Invalid provider account operation.');
    }
    const provider = getLlmProvider(providerId);
    if (action.kind !== 'list') providerRequestUsage.invalidate();
    try {
      if (providerId === 'chatgpt') {
        if (action.kind === 'select' && 'id' in action && typeof action.id === 'string') await chatGptOAuthService.selectAccount(action.id);
        else if (action.kind === 'remove' && 'id' in action && typeof action.id === 'string') await chatGptOAuthService.removeAccount(action.id);
        else if (action.kind !== 'list') return fail('INVALID_INPUT', 'Use device authorization to manage ChatGPT credentials.');
        return ok(await chatGptOAuthService.listAccounts());
      }
      if (!provider?.credentialKey || provider.adapter === 'media') return fail('INVALID_INPUT', 'Unknown provider.');
      if (action.kind === 'add' && 'key' in action && typeof action.key === 'string' && action.key.trim()
        && action.key.length <= 16384 && 'label' in action && typeof action.label === 'string' && action.label.length <= 80) {
        await credentialStore.updateProviderAccounts(provider.credentialKey, { kind: 'add', key: action.key.trim(), label: action.label.trim() });
      } else if ((action.kind === 'select' || action.kind === 'remove') && 'id' in action && typeof action.id === 'string') {
        await credentialStore.updateProviderAccounts(provider.credentialKey, { kind: action.kind, id: action.id });
      } else if (action.kind !== 'list') {
        return fail('INVALID_INPUT', 'Invalid provider account operation.');
      }
      return ok(await credentialStore.listProviderAccounts(provider.credentialKey));
    } catch {
      return fail('UNKNOWN_ERROR', 'Could not update provider accounts.');
    }
  });

  ipcMain.handle(IPC_CHANNELS.providerModels, async (_event, providerId: unknown) => {
    if (typeof providerId !== 'string') return fail('INVALID_INPUT', 'Invalid model provider.');
    const provider = getLlmProvider(providerId === 'chatgpt' ? 'openai' : providerId);
    if (!provider?.credentialKey || provider.adapter === 'media') return fail('INVALID_INPUT', 'Unknown model provider.');
    try {
      if (providerId === 'chatgpt') {
        return ok(await discoverProviderModels(provider, '', await chatGptOAuthService.acquireCredentials()));
      }
      const key = await credentialStore.getCredentialValue(provider.credentialKey);
      if (!key) return fail('INVALID_INPUT', 'No active provider account.');
      return ok(await discoverProviderModels(provider, key));
    } catch (error) {
      return fail('UNKNOWN_ERROR', error instanceof Error ? error.message : 'Could not load provider models.');
    }
  });

  const mcpServerInstance = new OpenVideoMcpServer();
  mcpServerInstance.setServices(projectStore, exportIpcService);
  mcpServerInstance.setGoogleFlowVideo(new GoogleFlowVideo(projectStore, assetLibraryStore, notifyProjectTimelineChanged, googleFlowCli));
  mcpServerInstance.setEditAssetOpener(async (projectId, assetId) =>
    (await assetLibraryStore.openPlaybackSource(projectId, assetId))?.file ?? null);
  mcpServerInstance.setTranscriptionService(transcriptionService);
  mcpServerInstance.setShortsService(shortsService);
  // Agent tools write the project straight to disk; tell open editors to reload
  // so the change shows up on the timeline instead of being silently shadowed.
  mcpServerInstance.setProjectTimelineChangeNotifier(notifyProjectTimelineChanged);

  ipcMain.handle(IPC_CHANNELS.mcpGetTools, async () => {
    try {
      const definition = getOpenVideoMcpDefinition();
      return ok(definition);
    } catch (err) {
      return fail('UNKNOWN_ERROR', err instanceof Error ? err.message : 'Failed to inspect MCP tools');
    }
  });

  ipcMain.handle(IPC_CHANNELS.mcpExecuteTool, async (event, toolName: string, params: unknown) => {
    if (!isWorkspaceSender(event)) return fail('PERMISSION_DENIED', 'Untrusted editing tool request.');
    return executeRegisteredEditorTool(mcpServerInstance, toolName, params);
  });

  const extensionTools = registerAgentExtensions(ipcMain, join(app.getPath('userData'), 'agent-extensions.json'));
  const registerSubtitle = registerProjectSubtitleFiles(ipcMain, join(app.getPath('userData'), 'project-subtitles'),
    projectId => projectStore.resolveDirectory(projectId),
    async projectId => (await projectStore.open(projectId)) !== null,
    path => shell.showItemInFolder(path),
    projectId => {
      for (const window of BrowserWindow.getAllWindows()) window.webContents.send(IPC_CHANNELS.projectSubtitlesChanged, projectId);
    },
    async () => {
      const result = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'SubRip subtitles', extensions: ['srt'] }] });
      return result.canceled ? undefined : result.filePaths[0];
    });
  const subtitleExport = createSubtitleExportTool(transcriptionService, registerSubtitle,
    createAgentChatModel([], credentialStore, chatGptOAuthService));
  const hyperframes = createHyperframesTool(comfyShots, projectStore);
  const cozyStudio = createCozyStudioTool(join(app.getPath('userData'), 'cozy-studio'));
  const agentChatTools = [...await createAgentChatTools(mcpServerInstance), ...extensionTools, ...createSpeechGenerationTools(speechGeneration, projectStore), subtitleExport, hyperframes, cozyStudio];
  const agentChatGraphBundle = buildAgentChatGraph({
    tools: agentChatTools,
    // Derived from the tools that exist, so a tool added tomorrow asks for
    // approval by default rather than because someone remembered a list.
    mutatingToolNames: agentChatMutatingToolNames(agentChatTools),
    spendToolNames: AGENT_CHAT_SPEND_TOOL_NAMES,
    canEditRelatedProject: (activeId, targetId) => areSavedProjectVersionsRelated(projectStore, activeId, targetId),
    resolveProjectFamily: activeId => getSavedProjectFamily(projectStore, activeId),
    perCallApprovalToolNames: new Set([...EXTERNAL_MCP_TOOL_NAMES, subtitleExport.name, hyperframes.name, ...GENERATION_PER_CALL_APPROVAL_TOOL_NAMES, 'saveGeneratedProjectSpeech', 'saveProjectBrandStyle']),
    createModel: createAgentChatModel(agentChatTools, credentialStore, chatGptOAuthService)
  });
  const agentChatSessions = new AgentChatSessionManager(agentChatGraphBundle);
  activeAgentChatSessions = agentChatSessions;
  registerLocalChatRuntimeSetup(ipcMain, event => reaAnalysisWindow !== null && !reaAnalysisWindow.isDestroyed()
    && event.sender === reaAnalysisWindow.webContents && event.senderFrame === reaAnalysisWindow.webContents.mainFrame);
  registerAgentChatIpcHandlers(ipcMain, agentChatSessions, new AgentChatHistoryStore(projectStore), {
    cancelChannel: IPC_CHANNELS.agentChatCancel,
    isTrustedSender: event => reaAnalysisWindow !== null && !reaAnalysisWindow.isDestroyed()
      && event.sender === reaAnalysisWindow.webContents && event.senderFrame === reaAnalysisWindow.webContents.mainFrame
  });
}

app.setName(APP_NAME);
app.setAboutPanelOptions({
  applicationName: APP_NAME,
  applicationVersion: app.getVersion(),
  copyright: 'Open source under the MIT License'
});

app.whenReady().then(async () => {
  await jevConfigStore.load();
  installApplicationMenu(() => {
    // The user asked, so an up-to-date or failed answer is reported here where
    // the startup path stays quiet about both.
    void promptForUpdate(updaterController, { reportNothingToDo: true, ...updaterPromptIo }).catch((error: unknown) => {
      console.error('Update check failed:', error);
    });
  });
  installDisplayMediaHandler();
  registerTimelineAssetProtocol({
    openAssetPlaybackSource: (projectId, assetId) => timelineIpcService.openAssetPlaybackSource(projectId, assetId),
    openGeneratedSpeechSource: jobId => speechGeneration.openPreview(jobId)
  });
  await installIpcHandlers();
  createWindow();

  // Checked after the window exists so the first result has somewhere to land,
  // and left unawaited so a slow or unreachable GitHub never delays startup.
  // Silent unless there is an update to act on: a launch that announces "up to
  // date" trains the user to dismiss the box that also carries the real one.
  void updaterController
    .start()
    // start() already checked; prompting from its result avoids a second
    // network round trip on every launch.
    .then((state) => promptForUpdateState(updaterController, state, { reportNothingToDo: false, ...updaterPromptIo }))
    .catch((error: unknown) => {
      console.error('Update check failed:', error);
    });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
}).catch((error: unknown) => {
  console.error('Electron startup failed:', error);
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

let shutdownStarted = false;
let shutdownComplete = false;
app.on('before-quit', event => {
  productionAssets.shutdown();
  publishingService.shutdown();
  if (shutdownComplete) return;
  event.preventDefault();
  if (shutdownStarted) return;
  shutdownStarted = true;
  const cleanup = Promise.allSettled([
    activeAgentChatSessions?.shutdown(),
    speechGeneration.shutdown(),
    comfyShots.shutdown(),
    shortsService.shutdown(),
    exportIpcService.shutdown(),
    transcriptionService.shutdown(),
    audioDetachService.shutdown(),
    reaAnalysis.dispose(),
    reaGeneration.dispose(),
    localProcesses.shutdown()
  ]);
  const finish = (): void => {
    if (shutdownComplete) return;
    shutdownComplete = true;
    clearTimeout(timeout);
    app.quit();
  };
  const timeout = setTimeout(() => {
    console.warn('[OpenScene] Timed out while waiting for background work to settle.');
    finish();
  }, 10_000);
  void cleanup.then(finish);
});
