import type { IpcMain } from 'electron';
import { IPC_CHANNELS } from '../shared/ipc';
import { INACTIVE_MEDIA_GENERATION } from '../shared/productScope';
import { fail } from './ipcResponses';

/** Keep the compatibility channel fail-closed for older renderer invocations. */
export function registerInactiveGeneration(ipcMain: IpcMain): void {
  ipcMain.handle(IPC_CHANNELS.openGoogleFlowChrome, async event => {
    if (event.senderFrame !== event.sender.mainFrame) return fail('INVALID_INPUT', 'Untrusted generation request.');
    return fail('INVALID_INPUT', INACTIVE_MEDIA_GENERATION);
  });
}
