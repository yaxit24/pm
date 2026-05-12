import { contextBridge, ipcRenderer, IpcRendererEvent } from 'electron';

export type Channels =
  | 'renderer/capture-screenshot'
  | 'renderer/get-version'
  | 'renderer/quit-app'
  | 'renderer/minimize-window'
  | 'renderer/set-api-key'
  | 'renderer/get-api-key'
  | 'renderer/has-api-key'
  | 'deepgram-start'
  | 'deepgram-audio'
  | 'deepgram-stop'
  | 'deepgram-transcript'
  | 'deepgram-connection'
  | 'deepgram-error'
  | 'deepgram-log'
  | 'enable-loopback-audio'
  | 'disable-loopback-audio';

const electronHandler = {
  ipcRendererProxy: {
    invoke: (channel: Channels, ...args: unknown[]) =>
      ipcRenderer.invoke(channel, ...args),
    on: (channel: Channels, func: (...args: unknown[]) => void) => {
      const subscription = (_event: IpcRendererEvent, ...args: unknown[]) =>
        func(...args);
      ipcRenderer.on(channel, subscription);

      return () => {
        ipcRenderer.removeListener(channel, subscription);
      };
    },
  },
  platform: 'darwin',
  osVersion: '14.0',
  enableLoopbackAudio: () => ipcRenderer.invoke('enable-loopback-audio'),
  disableLoopbackAudio: () => ipcRenderer.invoke('disable-loopback-audio'),
  showOnlyMeetingDetectorWindow: false,
};

contextBridge.exposeInMainWorld('electron', electronHandler);

export type ElectronHandler = typeof electronHandler;
