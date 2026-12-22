/**
 * The bridge between the studio (a sandboxed page without Node) and the main process.
 * It offers a fixed list of channels and nothing else: no ipcRenderer, no file system.
 *
 * File paths deserve care. The page may only use files that a person chose, so the path
 * of a File is reported to the main process here, where the page cannot forge it: only
 * files from the system's file dialog or from drag and drop have one.
 */
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import { EVENTS, GRANT, INVOKE, SEND } from './channels';

declare const __APP_VERSION__: string;

const allowed = (list: readonly string[], channel: string) => {
  if (!list.includes(channel)) throw new Error(`Unknown channel "${channel}"`);
};

contextBridge.exposeInMainWorld('nexus', {
  version: __APP_VERSION__,
  platform: process.platform,
  async invoke(channel: string, ...args: unknown[]) {
    allowed(INVOKE, channel);
    try {
      return await ipcRenderer.invoke(channel, ...args);
    } catch (err) {
      // "Error invoking remote method 'x': Error: message" -> "message"
      throw new Error(String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, ''));
    }
  },
  send(channel: string, ...args: unknown[]) {
    allowed(SEND, channel);
    ipcRenderer.send(channel, ...args);
  },
  on(channel: string, fn: (...args: unknown[]) => void) {
    allowed(EVENTS, channel);
    const listener = (_: IpcRendererEvent, ...args: unknown[]) => fn(...args);
    ipcRenderer.on(channel, listener);
    return () => void ipcRenderer.removeListener(channel, listener);
  },
  pathForFile(file: File) {
    const path = webUtils.getPathForFile(file);
    if (path) ipcRenderer.sendSync(GRANT, path);
    return path;
  },
});
