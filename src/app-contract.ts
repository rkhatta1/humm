import { DEFAULT_SHORTCUT } from './shortcut.ts';

export const APP_IPC_CHANNELS = {
  getSnapshot: 'humm:app:get-snapshot',
  saveSettings: 'humm:app:save-settings',
  deleteTranscript: 'humm:app:delete-transcript',
  clearHistory: 'humm:app:clear-history',
  copyTranscript: 'humm:app:copy-transcript',
  snapshotChanged: 'humm:app:snapshot-changed',
} as const;

export type TranscriptHistoryEntry = {
  id: string;
  text: string;
  createdAt: string;
};

export type AppSettingsSnapshot = {
  shortcut: string;
  autoPaste: boolean;
  transcriptRefinementEnabled: boolean;
  sarvamApiKeyConfigured: boolean;
  sarvamApiKeyStoredSecurely: boolean;
  openRouterApiKeyConfigured: boolean;
  openRouterApiKeyStoredSecurely: boolean;
  secureStorageAvailable: boolean;
};

export type AppSnapshot = {
  history: TranscriptHistoryEntry[];
  settings: AppSettingsSnapshot;
};

export type SaveSettingsCommand = {
  shortcut: string;
  autoPaste: boolean;
  transcriptRefinementEnabled: boolean;
  sarvamApiKey?: string;
  removeSarvamApiKey?: boolean;
  openRouterApiKey?: string;
  removeOpenRouterApiKey?: boolean;
};

export type SaveSettingsResult = {
  snapshot: AppSnapshot;
  status: 'saved' | 'auto-paste-unavailable' | 'secure-storage-unavailable';
};

export const DEFAULT_APP_SETTINGS = {
  shortcut: DEFAULT_SHORTCUT,
  autoPaste: false,
  transcriptRefinementEnabled: true,
} as const;

export type HummAppBridge = {
  getAppSnapshot: () => Promise<AppSnapshot>;
  saveSettings: (command: SaveSettingsCommand) => Promise<SaveSettingsResult>;
  deleteTranscript: (id: string) => Promise<AppSnapshot>;
  clearTranscriptHistory: () => Promise<AppSnapshot>;
  copyTranscript: (id: string) => Promise<void>;
  onAppSnapshotChanged: (listener: (snapshot: AppSnapshot) => void) => () => void;
};
