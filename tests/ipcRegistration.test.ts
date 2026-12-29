import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ProjectStore } from '../src/main/projectStore';
import { GOOGLE_FLOW_CHANNELS } from '../src/shared/googleFlow';
import { IPC_CHANNELS } from '../src/shared/ipc';
import { JEV_CREDENTIAL_CHANNELS } from '../src/shared/jevCredentials';
import { JEV_CONFIG_CHANNELS } from '../src/shared/jevConfig';
import { PRODUCTION_ASSET_CHANNELS } from '../src/shared/productionAssets';
import { PUBLISH_CHANNELS } from '../src/shared/publishing';
import { COMFY_SHOT_CHANNELS } from '../src/shared/comfyShot';
import { SPEECH_CHANNELS } from '../src/shared/speechGeneration';
import { VIDEO_GENERATION_CHANNELS } from '../src/shared/videoGeneration';
import { REA_ANALYSIS_CHANNELS } from '../src/shared/reaVideoAnalysis';
import { REA_GENERATION_CHANNELS } from '../src/shared/reaGenerationApi';

type AnyFunction = (...args: any[]) => any;

const mocks = vi.hoisted(() => {
  const state = {
    userDataDir: '',
    packaged: true,
    dialogResponse: 0,
    flowLoginResult: null as unknown,
    flowLoginCalls: [] as unknown[],
    generateImage: vi.fn(),
    flowStatusHook: null as (() => void) | null
  };
  const ipcHandlers = new Map<string, AnyFunction>();
  const ipcListeners = new Map<string, AnyFunction>();
  const appEvents = new Map<string, AnyFunction[]>();
  const windows: MockWindow[] = [];
  let resolveReady: () => void = () => {};
  const ready = new Promise<void>(resolve => { resolveReady = resolve; });

  class MockWindow {
    destroyed = false;
    readonly webContents: Record<string, unknown>;
    constructor(_options?: unknown) {
      const frame = {};
      this.webContents = {
        mainFrame: frame,
        isDestroyed: () => this.destroyed,
        on: () => {},
        once: () => {},
        setWindowOpenHandler: () => {},
        invalidate: () => {},
        send: () => {},
        loadURL: () => Promise.resolve(),
        loadFile: () => Promise.resolve(),
        setZoomLevel: () => {},
        getZoomLevel: () => 0,
        cut: () => {},
        copy: () => {},
        paste: () => {},
        selectAll: () => {},
        undo: () => {},
        redo: () => {}
      };
      windows.push(this);
    }
    once(_event: string, _callback: AnyFunction): void {}
    on(_event: string, _callback: AnyFunction): void {}
    loadFile(): Promise<void> { return Promise.resolve(); }
    loadURL(): Promise<void> { return Promise.resolve(); }
    show(): void {}
    isDestroyed(): boolean { return this.destroyed; }
    setMenuBarVisibility(): void {}
    setTitleBarOverlay(): void {}
    static getAllWindows(): MockWindow[] { return windows; }
    static getFocusedWindow(): MockWindow | null { return windows.find(window => !window.destroyed) ?? null; }
    static fromWebContents(contents: unknown): MockWindow | null {
      return windows.find(window => window.webContents === contents) ?? null;
    }
  }

  const app = {
    isPackaged: state.packaged,
    getPath: (name: string) => name === 'userData' ? state.userDataDir : join(state.userDataDir, name),
    getAppPath: () => process.cwd(),
    getVersion: () => '0.12.0',
    setName: () => {},
    setAboutPanelOptions: () => {},
    whenReady: () => ready,
    on: (event: string, callback: AnyFunction) => {
      appEvents.set(event, [...(appEvents.get(event) ?? []), callback]);
    },
    quit: () => {}
  };

  const ipcMain = {
    handle: (channel: string, handler: AnyFunction) => {
      if (ipcHandlers.has(channel)) throw new Error(`Duplicate ipcMain.handle registration for ${channel}`);
      ipcHandlers.set(channel, handler);
    },
    on: (channel: string, listener: AnyFunction) => {
      if (ipcListeners.has(channel)) throw new Error(`Duplicate ipcMain.on registration for ${channel}`);
      ipcListeners.set(channel, listener);
    }
  };

  const dialog = {
    showOpenDialog: async (_options?: unknown): Promise<{ canceled: boolean; filePaths: string[] }> => ({ canceled: true, filePaths: [] }),
    showSaveDialog: async (_options?: unknown): Promise<{ canceled: boolean }> => ({ canceled: true }),
    showMessageBox: async (_window?: unknown, _options?: unknown): Promise<{ response: number; checkboxChecked: boolean }> =>
      ({ response: state.dialogResponse, checkboxChecked: false })
  };

  const electron = {
    app,
    BrowserWindow: MockWindow,
    desktopCapturer: { getSources: async () => [] },
    dialog,
    ipcMain,
    Menu: {
      buildFromTemplate: () => ({ getMenuItemById: () => null }),
      setApplicationMenu: () => {}
    },
    nativeTheme: { shouldUseDarkColors: false },
    protocol: { registerSchemesAsPrivileged: () => {}, handle: () => {} },
    safeStorage: {
      isEncryptionAvailable: () => false,
      decryptString: () => '',
      encryptString: () => Buffer.alloc(0)
    },
    screen: {
      getAllDisplays: () => [],
      getPrimaryDisplay: () => ({ workAreaSize: { width: 1440, height: 900 } })
    },
    session: { defaultSession: { setDisplayMediaRequestHandler: () => {} } },
    shell: { openExternal: async () => {}, openPath: async () => '', showItemInFolder: () => {} },
    systemPreferences: { getMediaAccessStatus: () => 'granted' }
  };

  return { state, ipcHandlers, ipcListeners, appEvents, windows, resolveReady: () => resolveReady(), electron, MockWindow };
});

vi.mock('electron', () => mocks.electron);

vi.mock('electron-updater', () => ({
  default: {
    autoUpdater: {
      logger: null,
      autoDownload: true,
      autoInstallOnAppQuit: true,
      allowPrerelease: true,
      on: () => {},
      checkForUpdates: async () => null,
      downloadUpdate: async () => {},
      quitAndInstall: () => {}
    }
  }
}));

vi.mock('../src/main/googleFlowCli', async importOriginal => {
  const actual = await importOriginal<typeof import('../src/main/googleFlowCli')>();
  class FakeGoogleFlowCliService {
    async login() {
      mocks.state.flowLoginCalls.push(mocks.state.flowLoginResult);
      return mocks.state.flowLoginResult;
    }
    async getStatus() {
      mocks.state.flowStatusHook?.();
      return { installed: true, uvAvailable: true, authenticated: true, userEmail: 'flow@example.com', settings: { profile: 'default', browserVisibility: 'auto' } };
    }
    async install() { return this.getStatus(); }
    async updateSettings() {}
    generateImage = mocks.state.generateImage;
    async generateVideo() { throw new Error('Unexpected Flow video provider call in registration test.'); }
  }
  return { ...actual, GoogleFlowCliService: FakeGoogleFlowCliService };
});

const channelMaps: Record<string, Record<string, string>> = {
  IPC_CHANNELS,
  REA_ANALYSIS_CHANNELS,
  REA_GENERATION_CHANNELS,
  SPEECH_CHANNELS,
  PUBLISH_CHANNELS,
  PRODUCTION_ASSET_CHANNELS,
  COMFY_SHOT_CHANNELS,
  VIDEO_GENERATION_CHANNELS,
  GOOGLE_FLOW_CHANNELS,
  JEV_CREDENTIAL_CHANNELS,
  JEV_CONFIG_CHANNELS
};

async function preloadInboundChannels(): Promise<{ invokes: Set<string>; sends: Set<string> }> {
  const source = await readFile(new URL('../src/preload/index.ts', import.meta.url), 'utf8');
  const invokes = new Set<string>();
  const sends = new Set<string>();
  for (const match of source.matchAll(/ipcRenderer\.(invoke|send)\(([^,\n)]+)/gu)) {
    const expression = match[2]!.trim();
    const [mapName, key] = expression.split('.');
    const channel = mapName && key ? channelMaps[mapName]?.[key] : undefined;
    if (!channel) throw new Error(`Unresolved preload channel expression: ${expression}`);
    (match[1] === 'invoke' ? invokes : sends).add(channel);
  }
  return { invokes, sends };
}

describe('production startup IPC registration', () => {
  let userDataDir = '';

  beforeAll(async () => {
    userDataDir = await mkdtemp(join(tmpdir(), 'openscene-ipc-registration-'));
    mocks.state.userDataDir = userDataDir;
    (globalThis as { __dirname?: string }).__dirname = join(process.cwd(), 'src/main');
    (process as { resourcesPath?: string }).resourcesPath = join(process.cwd(), 'resources');
    await import('../src/main/index');
    mocks.resolveReady();
    await vi.waitFor(() => {
      expect(mocks.ipcHandlers.size).toBe(124);
      expect(mocks.ipcListeners.size).toBe(3);
      expect(mocks.windows).toHaveLength(1);
    }, { timeout: 30_000, interval: 50 });
  }, 60_000);

  afterAll(async () => {
    delete (globalThis as { __dirname?: string }).__dirname;
    delete (process as { resourcesPath?: string }).resourcesPath;
    await rm(userDataDir, { recursive: true, force: true });
  });

  it('registers every active handle and listener once with exact preload parity', async () => {
    const { invokes, sends } = await preloadInboundChannels();
    expect([...mocks.ipcHandlers.keys()].sort()).toEqual([...invokes].sort());
    expect([...mocks.ipcListeners.keys()].sort()).toEqual([...sends].sort());
    expect(invokes.size).toBe(124);
    expect(sends.size).toBe(3);
  });

  it('recreates the window on activation without re-registering IPC handlers', () => {
    const handlers = [...mocks.ipcHandlers.keys()].sort();
    const listeners = [...mocks.ipcListeners.keys()].sort();
    for (const window of mocks.windows) window.destroyed = true;
    mocks.windows.length = 0;
    for (const activate of mocks.appEvents.get('activate') ?? []) activate();
    expect(mocks.windows).toHaveLength(1);
    expect([...mocks.ipcHandlers.keys()].sort()).toEqual(handlers);
    expect([...mocks.ipcListeners.keys()].sort()).toEqual(listeners);
  });

  it('rejects untrusted senders on both Flow login channels and preserves distinct return shapes', async () => {
    const login = mocks.ipcHandlers.get(GOOGLE_FLOW_CHANNELS.login)!;
    const openChrome = mocks.ipcHandlers.get(IPC_CHANNELS.openGoogleFlowChrome)!;
    const status = {
      installed: true,
      uvAvailable: true,
      authenticated: true,
      userEmail: 'flow@example.com',
      credits: 42,
      settings: { profile: 'default', browserVisibility: 'auto' }
    };
    mocks.state.flowLoginResult = status;
    mocks.state.flowLoginCalls.length = 0;
    const untrusted = { sender: {}, senderFrame: {} };
    for (const handler of [login, openChrome]) {
      expect(await handler(untrusted)).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
    }
    expect(mocks.state.flowLoginCalls).toHaveLength(0);

    const activeWindow = mocks.windows[0]!;
    const trusted = { sender: activeWindow.webContents, senderFrame: activeWindow.webContents.mainFrame };
    expect(await login(trusted)).toEqual({ ok: true, value: status });
    expect(await openChrome(trusted)).toEqual({ ok: true, value: true });
    expect(mocks.state.flowLoginCalls).toHaveLength(2);
  });

  it('uses main-owned confirmation for direct reference generation and denies on cancel or lost window', async () => {
    const activeWindow = mocks.windows[0]!;
    const trusted = { sender: activeWindow.webContents, senderFrame: activeWindow.webContents.mainFrame };
    const originalOpen = mocks.electron.dialog.showOpenDialog;
    const originalMessage = mocks.electron.dialog.showMessageBox;
    const loginCallsBefore = mocks.state.flowLoginCalls.length;
    try {
      mocks.electron.dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [userDataDir] });
      const created: unknown = await mocks.ipcHandlers.get(IPC_CHANNELS.projectsCreate)!(trusted, { name: 'IPC consent' });
      expect(created).toMatchObject({ ok: true, value: { cancelled: false } });
      const projectId = (created as { value: { project: { id: string } } }).value.project.id;
      const generate = mocks.ipcHandlers.get(PRODUCTION_ASSET_CHANNELS.generateImage)!;
      mocks.electron.dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false });
      expect(await generate(trusted, { projectId, prompt: 'Denied', provider: 'google-flow', model: 'nano2' }))
        .toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
      mocks.electron.dialog.showMessageBox = async () => {
        activeWindow.destroyed = true;
        return { response: 1, checkboxChecked: false };
      };
      expect(await generate(trusted, { projectId, prompt: 'Lost window', provider: 'google-flow', model: 'nano2' }))
        .toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
      expect(mocks.state.flowLoginCalls).toHaveLength(loginCallsBefore);
    } finally {
      activeWindow.destroyed = false;
      mocks.electron.dialog.showOpenDialog = originalOpen;
      mocks.electron.dialog.showMessageBox = originalMessage;
    }
  });

  it('rejects approval when the workspace closes during the Flow status refresh', async () => {
    const activeWindow = mocks.windows[0]!;
    const trusted = { sender: activeWindow.webContents, senderFrame: activeWindow.webContents.mainFrame };
    const originalOpenDialog = mocks.electron.dialog.showOpenDialog;
    const originalMessage = mocks.electron.dialog.showMessageBox;
    try {
      mocks.electron.dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [userDataDir] });
      const created: unknown = await mocks.ipcHandlers.get(IPC_CHANNELS.projectsCreate)!(trusted, { name: 'Status refresh close' });
      expect(created).toMatchObject({ ok: true, value: { cancelled: false } });
      const projectId = (created as { value: { project: { id: string } } }).value.project.id;
      let statusCalls = 0;
      mocks.electron.dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
      mocks.state.flowStatusHook = () => {
        statusCalls += 1;
        if (statusCalls === 2) activeWindow.destroyed = true;
      };
      expect(await mocks.ipcHandlers.get(PRODUCTION_ASSET_CHANNELS.generateImage)!(trusted, {
        projectId, prompt: 'Workspace lost during refresh', provider: 'google-flow', model: 'nano2'
      })).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
      expect(statusCalls).toBeGreaterThanOrEqual(2);
    } finally {
      mocks.state.flowStatusHook = null;
      activeWindow.destroyed = false;
      mocks.electron.dialog.showOpenDialog = originalOpenDialog;
      mocks.electron.dialog.showMessageBox = originalMessage;
    }
  });

  it.each([
    ['initial reopen', 'close'],
    ['final guard', 'close'],
    ['final guard', 'replace frame']
  ])('rejects approval during the %s on workspace %s', async (stage, teardown) => {
    const activeWindow = mocks.windows[0]!;
    const trusted = { sender: activeWindow.webContents, senderFrame: activeWindow.webContents.mainFrame };
    const originalOpenDialog = mocks.electron.dialog.showOpenDialog;
    const originalMessage = mocks.electron.dialog.showMessageBox;
    const realOpen = ProjectStore.prototype.open;
    let releaseReopen!: () => void;
    const reopenGate = new Promise<void>(resolve => { releaseReopen = resolve; });
    let markReopenStarted!: () => void;
    const reopenStarted = new Promise<void>(resolve => { markReopenStarted = resolve; });
    let deferNextOpen = false;
    let statusCalls = 0;
    mocks.state.flowStatusHook = () => {
      if (++statusCalls === 2 && stage === 'final guard') deferNextOpen = true;
    };
    const openSpy = vi.spyOn(ProjectStore.prototype, 'open').mockImplementation(async function (this: ProjectStore, projectId: string) {
      if (deferNextOpen) {
        deferNextOpen = false;
        markReopenStarted();
        await reopenGate;
      }
      return realOpen.call(this, projectId);
    });
    try {
      mocks.electron.dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [userDataDir] });
      const created: unknown = await mocks.ipcHandlers.get(IPC_CHANNELS.projectsCreate)!(trusted, { name: 'Deferred reopen' });
      expect(created).toMatchObject({ ok: true, value: { cancelled: false } });
      const projectId = (created as { value: { project: { id: string } } }).value.project.id;
      mocks.electron.dialog.showMessageBox = async () => {
        deferNextOpen = stage === 'initial reopen';
        return { response: 1, checkboxChecked: false };
      };
      const approving = mocks.ipcHandlers.get(PRODUCTION_ASSET_CHANNELS.generateImage)!(trusted, {
        projectId, prompt: 'Teardown during reopen', provider: 'google-flow', model: 'nano2'
      });
      await reopenStarted;
      if (teardown === 'close') activeWindow.destroyed = true;
      else activeWindow.webContents.mainFrame = {};
      releaseReopen();
      expect(await approving).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
      expect(mocks.state.generateImage).not.toHaveBeenCalled();
    } finally {
      mocks.state.flowStatusHook = null;
      activeWindow.webContents.mainFrame = trusted.senderFrame;
      activeWindow.destroyed = false;
      openSpy.mockRestore();
      mocks.electron.dialog.showOpenDialog = originalOpenDialog;
      mocks.electron.dialog.showMessageBox = originalMessage;
    }
  });
});
