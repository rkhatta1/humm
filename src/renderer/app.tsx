import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';

import type {
  AppSnapshot,
  OpenRouterModelOption,
  TranscriptHistoryEntry,
} from '../app-contract';
import { parseShortcut, shortcutFromKeyboardInput } from '../shortcut';
import {
  mergeSettingsDraft,
  type DraftSettings,
} from './app-snapshot-sync';

const formatTime = (createdAt: string) =>
  new Intl.DateTimeFormat(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(createdAt));

const dateKey = (date: Date) =>
  `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;

const dateLabel = (createdAt: string) => {
  const date = new Date(createdAt);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (dateKey(date) === dateKey(today)) return 'Today';
  if (dateKey(date) === dateKey(yesterday)) return 'Yesterday';
  return new Intl.DateTimeFormat(undefined, {
    month: 'long',
    day: 'numeric',
    year: date.getFullYear() === today.getFullYear() ? undefined : 'numeric',
  }).format(date);
};

const groupHistory = (history: TranscriptHistoryEntry[]) => {
  const groups = new Map<string, TranscriptHistoryEntry[]>();
  for (const entry of history) {
    const label = dateLabel(entry.createdAt);
    groups.set(label, [...(groups.get(label) ?? []), entry]);
  }
  return [...groups.entries()];
};

const WaveMark = () => (
  <svg aria-hidden="true" className="brand-mark" viewBox="0 0 24 24">
    <path d="M3 12v3m3-8v10m3-13v16m3-11v6m3-9v12m3-8v4m3-5v6" />
  </svg>
);

const CopyIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24">
    <rect x="8" y="8" width="11" height="11" rx="2" />
    <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
  </svg>
);

const TrashIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24">
    <path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5" />
  </svg>
);

const CheckIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24">
    <path d="m5 12 4 4L19 6" />
  </svg>
);

const EyeIcon = ({ hidden }: { hidden: boolean }) => (
  <svg aria-hidden="true" viewBox="0 0 24 24">
    <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" />
    <circle cx="12" cy="12" r="2.5" />
    {hidden ? <path d="m4 4 16 16" /> : null}
  </svg>
);

const HistoryPanel = memo(
  ({
    history,
    onSnapshot,
  }: {
    history: TranscriptHistoryEntry[];
    onSnapshot: (snapshot: AppSnapshot) => void;
  }) => {
    const [copiedId, setCopiedId] = useState<string>();
    const clearDialog = useRef<HTMLDialogElement>(null);
    const groups = useMemo(() => groupHistory(history), [history]);

    const copyTranscript = async (id: string) => {
      await window.humm.copyTranscript(id);
      setCopiedId(id);
      window.setTimeout(
        () =>
          setCopiedId((current) => (current === id ? undefined : current)),
        1_200,
      );
    };

    const clearHistory = async () => {
      onSnapshot(await window.humm.clearTranscriptHistory());
      clearDialog.current?.close();
    };

    return (
      <section aria-labelledby="history-title" className="history-panel">
        <header className="section-heading">
          <div>
            <p className="eyebrow">Transcript ledger</p>
            <h1 id="history-title">History</h1>
          </div>
          <button
            className="text-button text-button--danger"
            disabled={history.length === 0}
            onClick={() => clearDialog.current?.showModal()}
            type="button"
          >
            Clear all
          </button>
        </header>

        <div className="history-scroll">
          {groups.length === 0 ? (
            <div className="empty-state">
              <WaveMark />
              <h2>No dictations yet</h2>
              <p>Your completed transcripts will appear here.</p>
            </div>
          ) : (
            groups.map(([label, entries]) => (
              <section className="history-group" key={label}>
                <h2>{label}</h2>
                {entries.map((entry) => (
                  <article className="history-row" key={entry.id}>
                    <time dateTime={entry.createdAt}>
                      {formatTime(entry.createdAt)}
                    </time>
                    <p>{entry.text}</p>
                    <div className="row-actions">
                      <button
                        aria-label={
                          copiedId === entry.id ? 'Copied' : 'Copy transcript'
                        }
                        className="icon-button"
                        onClick={() => void copyTranscript(entry.id)}
                        type="button"
                      >
                        {copiedId === entry.id ? <CheckIcon /> : <CopyIcon />}
                      </button>
                      <button
                        aria-label="Delete transcript"
                        className="icon-button icon-button--danger"
                        onClick={() =>
                          void window.humm
                            .deleteTranscript(entry.id)
                            .then(onSnapshot)
                        }
                        type="button"
                      >
                        <TrashIcon />
                      </button>
                    </div>
                  </article>
                ))}
              </section>
            ))
          )}
        </div>
        <footer className="history-footer">
          {history.length} {history.length === 1 ? 'entry' : 'entries'} · latest
          100
        </footer>

        <dialog className="confirm-dialog" ref={clearDialog}>
          <form method="dialog">
            <h2>Clear transcript history?</h2>
            <p>This permanently removes all {history.length} local entries.</p>
            <div>
              <button className="secondary-button" value="cancel">
                Cancel
              </button>
              <button
                className="danger-button"
                onClick={(event) => {
                  event.preventDefault();
                  void clearHistory();
                }}
                value="confirm"
              >
                Clear history
              </button>
            </div>
          </form>
        </dialog>
      </section>
    );
  },
);

export const HummApp = () => {
  const [snapshot, setSnapshot] = useState<AppSnapshot>();
  const [draft, setDraft] = useState<DraftSettings>();
  const [apiKey, setApiKey] = useState('');
  const [removeApiKey, setRemoveApiKey] = useState(false);
  const [showApiKey, setShowApiKey] = useState(false);
  const [openRouterApiKey, setOpenRouterApiKey] = useState('');
  const [removeOpenRouterApiKey, setRemoveOpenRouterApiKey] = useState(false);
  const [showOpenRouterApiKey, setShowOpenRouterApiKey] = useState(false);
  const [openRouterModels, setOpenRouterModels] = useState<
    OpenRouterModelOption[]
  >([]);
  const [modelCatalogStatus, setModelCatalogStatus] = useState<
    'idle' | 'loading' | 'loaded' | 'failed'
  >('idle');
  const [recordingShortcut, setRecordingShortcut] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');
  const dirtyRef = useRef(false);

  useEffect(() => {
    let active = true;
    const acceptSnapshot = (next: AppSnapshot) => {
      setSnapshot(next);
      setDraft((current) =>
        mergeSettingsDraft(current, next.settings, dirtyRef.current),
      );
    };
    void window.humm.getAppSnapshot().then((next) => {
      if (!active) return;
      acceptSnapshot(next);
    });
    const unsubscribe = window.humm.onAppSnapshotChanged((next) => {
      acceptSnapshot(next);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (
      !draft?.transcriptRefinementEnabled ||
      modelCatalogStatus !== 'idle'
    ) {
      return;
    }
    setModelCatalogStatus('loading');
    void window.humm.listOpenRouterModels().then(
      (models) => {
        setOpenRouterModels(models);
        setModelCatalogStatus('loaded');
      },
      () => setModelCatalogStatus('failed'),
    );
  }, [draft?.transcriptRefinementEnabled, modelCatalogStatus]);

  const updateDraft = (change: Partial<DraftSettings>) => {
    setDraft((current) => (current ? { ...current, ...change } : current));
    dirtyRef.current = true;
    setDirty(true);
    setFeedback('');
  };

  const recordShortcut = (event: KeyboardEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const shortcut = shortcutFromKeyboardInput(event);
    if (!shortcut) {
      setFeedback('Press a modifier and one letter, number, or navigation key.');
      return;
    }
    updateDraft({ shortcut: shortcut.canonical });
    setRecordingShortcut(false);
  };

  const save = async () => {
    if (!draft || saving) return;
    setSaving(true);
    setFeedback('');
    try {
      const result = await window.humm.saveSettings({
        shortcut: draft.shortcut,
        autoPaste: draft.autoPaste,
        transcriptRefinementEnabled: draft.transcriptRefinementEnabled,
        transcriptRefinementModel: draft.transcriptRefinementModel,
        ...(apiKey.trim() ? { sarvamApiKey: apiKey.trim() } : {}),
        ...(removeApiKey ? { removeSarvamApiKey: true } : {}),
        ...(openRouterApiKey.trim()
          ? { openRouterApiKey: openRouterApiKey.trim() }
          : {}),
        ...(removeOpenRouterApiKey
          ? { removeOpenRouterApiKey: true }
          : {}),
      });
      dirtyRef.current = false;
      setSnapshot(result.snapshot);
      setDraft(result.snapshot.settings);
      setApiKey('');
      setRemoveApiKey(false);
      setOpenRouterApiKey('');
      setRemoveOpenRouterApiKey(false);
      setDirty(false);
      setFeedback(
        result.status === 'saved'
          ? 'Changes saved.'
          : result.status === 'auto-paste-unavailable'
            ? 'Saved. Automatic paste is unavailable in this session.'
            : 'Saved, except API keys. Secure key storage is unavailable.',
      );
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'Could not save changes.');
    } finally {
      setSaving(false);
    }
  };

  if (!snapshot || !draft) {
    return <main className="app-loading">Loading Humm…</main>;
  }

  const shortcutDisplay = parseShortcut(draft.shortcut)?.display ?? draft.shortcut;
  const keyConfigured = snapshot.settings.sarvamApiKeyConfigured && !removeApiKey;
  const openRouterKeyConfigured =
    snapshot.settings.openRouterApiKeyConfigured && !removeOpenRouterApiKey;
  const saveDisabled =
    !dirty &&
    !apiKey.trim() &&
    !removeApiKey &&
    !openRouterApiKey.trim() &&
    !removeOpenRouterApiKey;

  return (
    <main className="app-shell">
      <header className="app-header">
        <span className="app-brand"><WaveMark />Humm</span>
        <span className="app-header__note">Local ledger · optional AI cleanup</span>
      </header>

      <div className="app-columns">
        <HistoryPanel history={snapshot.history} onSnapshot={setSnapshot} />

        <section aria-labelledby="settings-title" className="settings-panel">
          <header className="section-heading">
            <div>
              <p className="eyebrow">Preferences</p>
              <h1 id="settings-title">Settings</h1>
            </div>
          </header>

          <div className="settings-fields">
            <div className="setting-block">
              <label id="shortcut-label">Dictation shortcut</label>
              <button
                aria-labelledby="shortcut-label"
                className="shortcut-recorder"
                data-recording={recordingShortcut}
                onBlur={() => setRecordingShortcut(false)}
                onClick={() => {
                  setRecordingShortcut(true);
                  setFeedback('Press the new shortcut now.');
                }}
                onKeyDown={recordShortcut}
                type="button"
              >
                {recordingShortcut ? 'Listening for keys…' : shortcutDisplay}
                <span aria-hidden="true">⌨</span>
              </button>
              <p>Hold to dictate. Release to transcribe and paste.</p>
            </div>

            <div className="setting-block setting-block--row">
              <div>
                <label htmlFor="auto-paste">Automatic paste</label>
                <p>Paste completed dictation into the focused app.</p>
              </div>
              <label className="switch">
                <input
                  checked={draft.autoPaste}
                  id="auto-paste"
                  onChange={(event) => updateDraft({ autoPaste: event.target.checked })}
                  type="checkbox"
                />
                <span aria-hidden="true" />
              </label>
            </div>

            <div className="setting-block">
              <label htmlFor="sarvam-key">Sarvam API key</label>
              <div className="secret-field">
                <input
                  autoComplete="off"
                  disabled={!snapshot.settings.secureStorageAvailable}
                  id="sarvam-key"
                  onChange={(event) => {
                    setApiKey(event.target.value);
                    setRemoveApiKey(false);
                    dirtyRef.current = true;
                    setDirty(true);
                    setFeedback('');
                  }}
                  placeholder={keyConfigured ? 'Configured' : 'Enter API key'}
                  type={showApiKey ? 'text' : 'password'}
                  value={apiKey}
                />
                <button
                  aria-label={showApiKey ? 'Hide API key' : 'Show API key'}
                  className="secret-toggle"
                  onClick={() => setShowApiKey((current) => !current)}
                  type="button"
                >
                  <EyeIcon hidden={showApiKey} />
                </button>
              </div>
              <div className="setting-help">
                <p>
                  {snapshot.settings.secureStorageAvailable
                    ? keyConfigured
                      ? snapshot.settings.sarvamApiKeyStoredSecurely
                        ? 'Stored with your desktop keyring.'
                        : 'Configured from the local environment.'
                      : 'Your key will be encrypted by your desktop keyring.'
                    : 'Secure key storage is unavailable on this desktop.'}
                </p>
                {keyConfigured ? (
                  <button
                    className="text-button text-button--danger"
                    onClick={() => {
                      setRemoveApiKey(true);
                      setApiKey('');
                      dirtyRef.current = true;
                      setDirty(true);
                    }}
                    type="button"
                  >
                    Remove key
                  </button>
                ) : null}
              </div>
            </div>

            <div className="setting-block setting-block--row">
              <div>
                <label htmlFor="transcript-refinement">
                  Transcript cleanup
                </label>
                <p>
                  {draft.transcriptRefinementEnabled
                    ? 'Better formatting with a short OpenRouter delay.'
                    : 'Fastest delivery with the raw transcript.'}
                </p>
              </div>
              <label className="switch">
                <input
                  checked={draft.transcriptRefinementEnabled}
                  id="transcript-refinement"
                  onChange={(event) =>
                    updateDraft({
                      transcriptRefinementEnabled: event.target.checked,
                    })
                  }
                  type="checkbox"
                />
                <span aria-hidden="true" />
              </label>
            </div>

            {draft.transcriptRefinementEnabled ? (
              <div className="setting-block">
                <label htmlFor="transcript-refinement-model">
                  Cleanup model
                </label>
                <input
                  autoComplete="off"
                  className="model-selector"
                  id="transcript-refinement-model"
                  list="openrouter-models"
                  onChange={(event) =>
                    updateDraft({
                      transcriptRefinementModel: event.target.value,
                    })
                  }
                  placeholder="Search OpenRouter models"
                  spellCheck={false}
                  type="text"
                  value={draft.transcriptRefinementModel}
                />
                <datalist id="openrouter-models">
                  {openRouterModels.map((model) => (
                    <option
                      key={model.id}
                      label={`${model.name}${model.free ? ' · Free' : ''}`}
                      value={model.id}
                    />
                  ))}
                </datalist>
                <p>
                  {modelCatalogStatus === 'loading'
                    ? 'Loading compatible text models from OpenRouter…'
                    : modelCatalogStatus === 'failed'
                      ? 'Could not load the catalog. Enter an OpenRouter model ID.'
                      : `${openRouterModels.length} compatible text models. Free models appear first.`}
                </p>
              </div>
            ) : null}

            <div className="setting-block">
              <label htmlFor="openrouter-key">OpenRouter API key</label>
              <div className="secret-field">
                <input
                  autoComplete="off"
                  disabled={!snapshot.settings.secureStorageAvailable}
                  id="openrouter-key"
                  onChange={(event) => {
                    setOpenRouterApiKey(event.target.value);
                    setRemoveOpenRouterApiKey(false);
                    dirtyRef.current = true;
                    setDirty(true);
                    setFeedback('');
                  }}
                  placeholder={
                    openRouterKeyConfigured ? 'Configured' : 'Enter API key'
                  }
                  type={showOpenRouterApiKey ? 'text' : 'password'}
                  value={openRouterApiKey}
                />
                <button
                  aria-label={
                    showOpenRouterApiKey
                      ? 'Hide OpenRouter API key'
                      : 'Show OpenRouter API key'
                  }
                  className="secret-toggle"
                  onClick={() =>
                    setShowOpenRouterApiKey((current) => !current)
                  }
                  type="button"
                >
                  <EyeIcon hidden={showOpenRouterApiKey} />
                </button>
              </div>
              <div className="setting-help">
                <p>
                  {snapshot.settings.secureStorageAvailable
                    ? openRouterKeyConfigured
                      ? snapshot.settings.openRouterApiKeyStoredSecurely
                        ? 'Stored with your desktop keyring.'
                        : 'Configured from the local environment.'
                      : 'Required for OpenRouter transcript cleanup.'
                    : 'Secure key storage is unavailable on this desktop.'}
                </p>
                {openRouterKeyConfigured ? (
                  <button
                    className="text-button text-button--danger"
                    onClick={() => {
                      setRemoveOpenRouterApiKey(true);
                      setOpenRouterApiKey('');
                      dirtyRef.current = true;
                      setDirty(true);
                    }}
                    type="button"
                  >
                    Remove key
                  </button>
                ) : null}
              </div>
              <p>
                {draft.transcriptRefinementEnabled
                  ? 'Final Transcript text is sent to OpenRouter for formatting. Audio and Partial Transcripts are never sent.'
                  : 'Cleanup is off. Final Transcripts are delivered without contacting OpenRouter.'}
              </p>
            </div>
          </div>

          <footer className="settings-footer">
            <p aria-live="polite" className="save-feedback">{feedback}</p>
            <button
              className="save-button"
              disabled={saveDisabled || saving}
              onClick={() => void save()}
              type="button"
            >
              {saving ? 'Saving…' : 'Save changes'}
              <CheckIcon />
            </button>
          </footer>
        </section>
      </div>

    </main>
  );
};
