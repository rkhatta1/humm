// See the Electron documentation for details on how to use preload scripts:
// https://www.electronjs.org/docs/latest/tutorial/process-model#preload-scripts
import {
  contextBridge,
  ipcRenderer,
  type IpcRendererEvent,
} from 'electron';

import {
  HUMM_IPC_CHANNELS,
  type HummBridge,
} from './dictation-contract';
import { APP_IPC_CHANNELS } from './app-contract';

const hummBridge: HummBridge = Object.freeze({
  getAppSnapshot: () => ipcRenderer.invoke(APP_IPC_CHANNELS.getSnapshot),
  listOpenRouterModels: () =>
    ipcRenderer.invoke(APP_IPC_CHANNELS.listOpenRouterModels),
  saveSettings: (command) =>
    ipcRenderer.invoke(APP_IPC_CHANNELS.saveSettings, command),
  deleteTranscript: (id) =>
    ipcRenderer.invoke(APP_IPC_CHANNELS.deleteTranscript, id),
  clearTranscriptHistory: () =>
    ipcRenderer.invoke(APP_IPC_CHANNELS.clearHistory),
  copyTranscript: (id) =>
    ipcRenderer.invoke(APP_IPC_CHANNELS.copyTranscript, id),
  getReadiness: () => ipcRenderer.invoke(HUMM_IPC_CHANNELS.getReadiness),
  startDictation: (command) =>
    ipcRenderer.invoke(HUMM_IPC_CHANNELS.startDictation, command),
  stopDictation: (command) =>
    ipcRenderer.invoke(HUMM_IPC_CHANNELS.stopDictation, command),
  failDictation: (failure) =>
    ipcRenderer.invoke(HUMM_IPC_CHANNELS.failDictation, failure),
  sendAudio: (audio) =>
    ipcRenderer.send(HUMM_IPC_CHANNELS.dictationAudio, audio),
  onDictationUpdate: (listener) => {
    const handleUpdate = (
      _event: IpcRendererEvent,
      update: Parameters<typeof listener>[0],
    ) => listener(update);

    ipcRenderer.on(HUMM_IPC_CHANNELS.dictationUpdate, handleUpdate);

    return () => {
      ipcRenderer.removeListener(
        HUMM_IPC_CHANNELS.dictationUpdate,
        handleUpdate,
      );
    };
  },
  onGlobalShortcut: (listener) => {
    const handleTransition = (
      _event: IpcRendererEvent,
      transition: unknown,
    ) => {
      if (transition === 'pressed' || transition === 'released') {
        listener(transition);
      }
    };

    ipcRenderer.on(HUMM_IPC_CHANNELS.globalShortcut, handleTransition);

    return () => {
      ipcRenderer.removeListener(
        HUMM_IPC_CHANNELS.globalShortcut,
        handleTransition,
      );
    };
  },
  onAppSnapshotChanged: (listener) => {
    const handleSnapshot = (
      _event: IpcRendererEvent,
      snapshot: Parameters<typeof listener>[0],
    ) => listener(snapshot);

    ipcRenderer.on(APP_IPC_CHANNELS.snapshotChanged, handleSnapshot);
    return () => {
      ipcRenderer.removeListener(
        APP_IPC_CHANNELS.snapshotChanged,
        handleSnapshot,
      );
    };
  },
});

contextBridge.exposeInMainWorld('humm', hummBridge);
