import { DEFAULT_SHORTCUT } from './shortcut.ts';

export const APP_IPC_CHANNELS = {
  getSnapshot: 'humm:app:get-snapshot',
  listOpenRouterModels: 'humm:app:list-openrouter-models',
  saveSettings: 'humm:app:save-settings',
  deleteTranscript: 'humm:app:delete-transcript',
  clearHistory: 'humm:app:clear-history',
  copyTranscript: 'humm:app:copy-transcript',
  snapshotChanged: 'humm:app:snapshot-changed',
} as const;

export const DEFAULT_TRANSCRIPT_REFINEMENT_MODEL =
  'nvidia/nemotron-3.5-lightning:free';

export const isOpenRouterModelId = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= 200 &&
  !/\s/.test(value);

export type TranscriptHistoryEntry = {
  id: string;
  text: string;
  createdAt: string;
};

export type AppSettingsSnapshot = {
  shortcut: string;
  autoPaste: boolean;
  transcriptRefinementEnabled: boolean;
  transcriptRefinementModel: string;
  sarvamApiKeyConfigured: boolean;
  sarvamApiKeyStoredSecurely: boolean;
  openRouterApiKeyConfigured: boolean;
  openRouterApiKeyStoredSecurely: boolean;
  secureStorageAvailable: boolean;
};

export type OpenRouterModelOption = {
  id: string;
  name: string;
  free: boolean;
};

export type AppSnapshot = {
  history: TranscriptHistoryEntry[];
  settings: AppSettingsSnapshot;
};

export type SaveSettingsCommand = {
  shortcut: string;
  autoPaste: boolean;
  transcriptRefinementEnabled: boolean;
  transcriptRefinementModel: string;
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
  transcriptRefinementModel: DEFAULT_TRANSCRIPT_REFINEMENT_MODEL,
} as const;

export type HummAppBridge = {
  getAppSnapshot: () => Promise<AppSnapshot>;
  listOpenRouterModels: () => Promise<OpenRouterModelOption[]>;
  saveSettings: (command: SaveSettingsCommand) => Promise<SaveSettingsResult>;
  deleteTranscript: (id: string) => Promise<AppSnapshot>;
  clearTranscriptHistory: () => Promise<AppSnapshot>;
  copyTranscript: (id: string) => Promise<void>;
  onAppSnapshotChanged: (listener: (snapshot: AppSnapshot) => void) => () => void;
};
