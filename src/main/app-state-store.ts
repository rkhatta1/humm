import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  DEFAULT_APP_SETTINGS,
  isOpenRouterModelId,
  type TranscriptHistoryEntry,
} from '../app-contract.ts';
import { parseShortcut } from '../shortcut.ts';

const STATE_VERSION = 1;
const HISTORY_LIMIT = 100;

type StoredSettings = {
  shortcut: string;
  autoPaste: boolean;
  transcriptRefinementEnabled: boolean;
  transcriptRefinementModel: string;
  encryptedSarvamApiKey?: string;
  sarvamApiKeyRemoved?: boolean;
  encryptedOpenRouterApiKey?: string;
  openRouterApiKeyRemoved?: boolean;
};

type StoredState = {
  version: typeof STATE_VERSION;
  history: TranscriptHistoryEntry[];
  settings: StoredSettings;
};

const createDefaultState = (): StoredState => ({
  version: STATE_VERSION,
  history: [],
  settings: { ...DEFAULT_APP_SETTINGS },
});

const isHistoryEntry = (value: unknown): value is TranscriptHistoryEntry => {
  if (!isRecord(value)) return false;
  const { id, text, createdAt } = value;
  return (
    typeof id === 'string' &&
    id.length > 0 &&
    typeof text === 'string' &&
    text.trim().length > 0 &&
    typeof createdAt === 'string' &&
    !Number.isNaN(Date.parse(createdAt))
  );
};

const parseStoredState = (value: unknown): StoredState => {
  if (!isRecord(value) || value.version !== STATE_VERSION) {
    return createDefaultState();
  }

  const settings = isRecord(value.settings) ? value.settings : {};
  const shortcut =
    typeof settings.shortcut === 'string' && parseShortcut(settings.shortcut)
      ? parseShortcut(settings.shortcut)!.canonical
      : DEFAULT_APP_SETTINGS.shortcut;

  return {
    version: STATE_VERSION,
    history: Array.isArray(value.history)
      ? value.history.filter(isHistoryEntry).slice(0, HISTORY_LIMIT)
      : [],
    settings: {
      shortcut,
      autoPaste: settings.autoPaste === true,
      transcriptRefinementEnabled:
        settings.transcriptRefinementEnabled !== false,
      transcriptRefinementModel:
        isOpenRouterModelId(settings.transcriptRefinementModel)
          ? settings.transcriptRefinementModel
          : DEFAULT_APP_SETTINGS.transcriptRefinementModel,
      ...(typeof settings.encryptedSarvamApiKey === 'string'
        ? { encryptedSarvamApiKey: settings.encryptedSarvamApiKey }
        : {}),
      ...(settings.sarvamApiKeyRemoved === true
        ? { sarvamApiKeyRemoved: true }
        : {}),
      ...(typeof settings.encryptedOpenRouterApiKey === 'string'
        ? { encryptedOpenRouterApiKey: settings.encryptedOpenRouterApiKey }
        : {}),
      ...(settings.openRouterApiKeyRemoved === true
        ? { openRouterApiKeyRemoved: true }
        : {}),
    },
  };
};

export class AppStateStore {
  private readonly filePath: string;
  private state: StoredState;
  private writeQueue = Promise.resolve();

  private constructor(filePath: string, state: StoredState) {
    this.filePath = filePath;
    this.state = state;
  }

  static async open(filePath: string) {
    let state = createDefaultState();
    try {
      state = parseStoredState(JSON.parse(await readFile(filePath, 'utf8')));
    } catch (error) {
      if (!isMissingFile(error) && !(error instanceof SyntaxError)) throw error;
    }
    return new AppStateStore(filePath, state);
  }

  snapshot() {
    return structuredClone(this.state);
  }

  transcript(id: string) {
    return this.state.history.find((entry) => entry.id === id);
  }

  addTranscript(entry: TranscriptHistoryEntry) {
    return this.mutate((state) => {
      state.history = [
        entry,
        ...state.history.filter((candidate) => candidate.id !== entry.id),
      ].slice(0, HISTORY_LIMIT);
    });
  }

  deleteTranscript(id: string) {
    return this.mutate((state) => {
      state.history = state.history.filter((entry) => entry.id !== id);
    });
  }

  clearHistory() {
    return this.mutate((state) => {
      state.history = [];
    });
  }

  updateSettings(settings: Partial<StoredSettings>) {
    return this.mutate((state) => {
      state.settings = { ...state.settings, ...settings };
      if (settings.encryptedSarvamApiKey) {
        delete state.settings.sarvamApiKeyRemoved;
      }
      if (settings.sarvamApiKeyRemoved) {
        delete state.settings.encryptedSarvamApiKey;
      }
      if (settings.encryptedOpenRouterApiKey) {
        delete state.settings.openRouterApiKeyRemoved;
      }
      if (settings.openRouterApiKeyRemoved) {
        delete state.settings.encryptedOpenRouterApiKey;
      }
    });
  }

  private mutate(change: (state: StoredState) => void) {
    change(this.state);
    const snapshot = this.snapshot();
    this.writeQueue = this.writeQueue.then(() => this.write(snapshot));
    return this.writeQueue.then(() => this.snapshot());
  }

  private async write(state: StoredState) {
    await mkdir(path.dirname(this.filePath), { recursive: true });
    const temporaryPath = `${this.filePath}.tmp`;
    await writeFile(temporaryPath, `${JSON.stringify(state, null, 2)}\n`, {
      mode: 0o600,
    });
    await rename(temporaryPath, this.filePath);
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isMissingFile = (error: unknown) =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT';
