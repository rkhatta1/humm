import {
  StrictMode,
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { createRoot } from 'react-dom/client';

import type {
  DictationReadiness,
  DictationState,
  DictationUpdate,
} from './dictation-contract';
import './index.css';
import { MicrophoneCapture } from './renderer/microphone-capture';

type ReadinessState =
  | { status: 'checking' }
  | { status: 'ready'; readiness: DictationReadiness }
  | { status: 'unavailable' };

type HoldInput =
  | { source: 'pointer'; pointerId: number }
  | { source: 'keyboard'; key: ' ' | 'Enter' }
  | { source: 'global' };

type ActiveHold = HoldInput & { dictationId: string };
type AutoPasteState =
  | 'disabled'
  | 'enabling'
  | 'ready'
  | 'unavailable';

const AUTO_PASTE_STORAGE_KEY = 'humm:auto-paste';

const isTerminal = (state: DictationState) =>
  state === 'completed' || state === 'failed';

const Humm = () => {
  const [readinessState, setReadinessState] = useState<ReadinessState>({
    status: 'checking',
  });
  const [dictation, setDictation] = useState<DictationUpdate>();
  const [autoPasteState, setAutoPasteState] =
    useState<AutoPasteState>('disabled');
  const activeHold = useRef<ActiveHold | undefined>(undefined);
  const activeCapture = useRef<
    { dictationId: string; capture: MicrophoneCapture } | undefined
  >(undefined);

  const stopCapture = useCallback((dictationId?: string) => {
    const current = activeCapture.current;
    if (!current || (dictationId && current.dictationId !== dictationId)) return;

    activeCapture.current = undefined;
    current.capture.stop();
  }, []);

  useEffect(() => {
    let active = true;

    window.humm.getReadiness().then(
      (readiness) => {
        if (active) setReadinessState({ status: 'ready', readiness });
      },
      () => {
        if (active) setReadinessState({ status: 'unavailable' });
      },
    );

    return () => {
      active = false;
    };
  }, []);

  const setAutoPaste = useCallback(async (enabled: boolean) => {
    if (!enabled) {
      setAutoPasteState('disabled');
      try {
        localStorage.removeItem(AUTO_PASTE_STORAGE_KEY);
      } catch {
        // Preference persistence is best-effort.
      }
      await window.humm.setAutoPasteEnabled(false).catch(() => undefined);
      return;
    }

    setAutoPasteState('enabling');
    const status = await window.humm
      .setAutoPasteEnabled(true)
      .catch(() => 'unavailable' as const);
    setAutoPasteState(status === 'ready' ? 'ready' : 'unavailable');
    try {
      if (status === 'ready') {
        localStorage.setItem(AUTO_PASTE_STORAGE_KEY, 'enabled');
      } else {
        localStorage.removeItem(AUTO_PASTE_STORAGE_KEY);
      }
    } catch {
      // Preference persistence is best-effort.
    }
  }, []);

  useEffect(() => {
    try {
      if (localStorage.getItem(AUTO_PASTE_STORAGE_KEY) === 'enabled') {
        void setAutoPaste(true);
      }
    } catch {
      // Automatic paste remains disabled when storage is unavailable.
    }
  }, [setAutoPaste]);

  useEffect(
    () =>
      window.humm.onDictationUpdate((update) => {
        setDictation((current) => {
          if (
            current?.dictationId !== update.dictationId ||
            isTerminal(current.state)
          ) {
            return current;
          }

          if (isTerminal(update.state)) {
            activeHold.current = undefined;
            stopCapture(update.dictationId);
          }
          return update;
        });
      }),
    [stopCapture],
  );

  const available =
    readinessState.status === 'ready' &&
    readinessState.readiness.dictation.available;
  const checking = readinessState.status === 'checking';
  const lifecycle = dictation?.state ?? 'idle';

  const showFailure = useCallback((
    dictationId: string,
    error: 'microphone' | 'startup',
  ) => {
    stopCapture(dictationId);
    setDictation((current) => {
      if (
        current?.dictationId !== dictationId ||
        isTerminal(current.state)
      ) {
        return current;
      }

      if (activeHold.current?.dictationId === dictationId) {
        activeHold.current = undefined;
      }
      return { ...current, state: 'failed', error };
    });
  }, [stopCapture]);

  const beginHold = useCallback(
    (hold: HoldInput) => {
      if (!available || activeHold.current) return false;

      const dictationId = crypto.randomUUID();
      activeHold.current = { ...hold, dictationId };
      setDictation({
        dictationId,
        state: 'starting',
        timeline: { press: 0 },
      });

      const capture = new MicrophoneCapture({
        dictationId,
        onAudio: (audio) => window.humm.sendAudio(audio),
        onFailure: () => {
          showFailure(dictationId, 'microphone');
          void window.humm
            .failDictation({ dictationId, error: 'microphone' })
            .catch(() => undefined);
        },
      });
      activeCapture.current = { dictationId, capture };

      void capture.start();
      void window.humm
        .startDictation({ dictationId })
        .catch(() => showFailure(dictationId, 'startup'));
      return true;
    },
    [available, showFailure],
  );

  const endHold = useCallback(() => {
    const hold = activeHold.current;
    if (!hold) return;

    stopCapture(hold.dictationId);
    activeHold.current = undefined;
    setDictation((current) =>
      current?.dictationId === hold.dictationId &&
      !isTerminal(current.state)
        ? { ...current, state: 'finalizing' }
        : current,
    );
    void window.humm
      .stopDictation({ dictationId: hold.dictationId })
      .catch(() => showFailure(hold.dictationId, 'startup'));
  }, [showFailure, stopCapture]);

  useEffect(
    () =>
      window.humm.onGlobalShortcut((transition) => {
        if (transition === 'pressed') {
          beginHold({ source: 'global' });
          return;
        }

        if (activeHold.current?.source === 'global') endHold();
      }),
    [beginHold, endHold],
  );

  useEffect(() => {
    const handlePageHide = () => stopCapture();
    window.addEventListener('blur', endHold);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      window.removeEventListener('blur', endHold);
      window.removeEventListener('pagehide', handlePageHide);
      stopCapture();
    };
  }, [endHold, stopCapture]);

  const handlePointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    if (
      beginHold({ source: 'pointer', pointerId: event.pointerId })
    ) {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  };

  const handlePointerEnd = (event: PointerEvent<HTMLButtonElement>) => {
    const hold = activeHold.current;
    if (hold?.source !== 'pointer' || hold.pointerId !== event.pointerId) {
      return;
    }

    endHold();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== ' ' && event.key !== 'Enter') return;

    event.preventDefault();
    if (!event.repeat) beginHold({ source: 'keyboard', key: event.key });
  };

  const handleKeyUp = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== ' ' && event.key !== 'Enter') return;

    event.preventDefault();
    const hold = activeHold.current;
    if (hold?.source === 'keyboard' && hold.key === event.key) endHold();
  };

  const transcript =
    dictation?.finalTranscript ?? dictation?.partialTranscript;
  const transcriptKind = dictation?.finalTranscript
    ? 'Final Transcript'
    : 'Partial Transcript';

  return (
    <main className="grid min-h-screen place-items-center bg-zinc-950 p-6 text-zinc-50">
      <section className="w-full max-w-xl rounded-3xl border border-zinc-800 bg-zinc-900/60 p-8 shadow-2xl shadow-black/30">
        <p className="text-sm font-medium tracking-[0.3em] text-emerald-400">
          humm
        </p>
        <h1 className="mt-4 text-3xl font-semibold tracking-tight">
          {checking
            ? 'Checking Dictation readiness…'
            : available
              ? `Dictation is ${lifecycle}.`
              : 'Dictation is unavailable.'}
        </h1>
        <p className="mt-3 text-sm leading-6 text-zinc-400">
          {checking
            ? 'Humm is verifying its local configuration.'
            : available
              ? 'Hold Ctrl+Shift+Space anywhere, or hold the button here.'
              : readinessState.status === 'unavailable'
                ? 'Humm could not verify its readiness. Restart and try again.'
                : 'Add the local Sarvam subscription key, then restart Humm.'}
        </p>

        <button
          aria-pressed={activeHold.current !== undefined}
          className="mt-8 w-full touch-none select-none rounded-2xl bg-emerald-400 px-5 py-4 text-sm font-semibold text-zinc-950 transition enabled:hover:bg-emerald-300 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500"
          disabled={!available || lifecycle === 'finalizing'}
          onKeyDown={handleKeyDown}
          onKeyUp={handleKeyUp}
          onLostPointerCapture={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerEnd}
          type="button"
        >
          {lifecycle === 'finalizing' ? 'Finalizing…' : 'Hold to dictate'}
        </button>

        <label className="mt-4 flex items-start gap-3 rounded-2xl border border-zinc-800 bg-zinc-950/50 px-4 py-3">
          <input
            checked={
              autoPasteState === 'ready' || autoPasteState === 'enabling'
            }
            className="mt-1 size-4 accent-emerald-400"
            disabled={autoPasteState === 'enabling'}
            onChange={(event) => {
              void setAutoPaste(event.currentTarget.checked);
            }}
            type="checkbox"
          />
          <span>
            <span className="block text-sm font-medium text-zinc-200">
              Paste Final Transcripts automatically
            </span>
            <span className="mt-1 block text-xs leading-5 text-zinc-500">
              {autoPasteState === 'enabling'
                ? 'Waiting for desktop keyboard permission…'
                : autoPasteState === 'unavailable'
                  ? 'Automatic paste is unavailable. Clipboard Delivery still works.'
                  : 'Humm copies first, then pastes into the focused application.'}
            </span>
          </span>
        </label>

        <div aria-live="polite" className="mt-8 space-y-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-zinc-500">
              {transcriptKind}
            </p>
            <p className="mt-2 min-h-12 text-base leading-7 text-zinc-100">
              {dictation?.outcome === 'no-speech'
                ? 'No Speech'
                : (transcript ?? 'No transcript for this Dictation yet.')}
            </p>
          </div>

          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-zinc-500">
              Latency Timeline
            </p>
            <dl className="mt-2 grid grid-cols-2 gap-2 text-sm text-zinc-300">
              {dictation
                ? Object.entries(dictation.timeline).map(([marker, value]) => (
                    <div
                      className="flex justify-between rounded-lg bg-zinc-950/60 px-3 py-2"
                      key={marker}
                    >
                      <dt>{marker}</dt>
                      <dd>{value.toFixed(1)} ms</dd>
                    </div>
                  ))
                : 'Begin a Dictation to collect timing markers.'}
            </dl>
          </div>

          {dictation?.error ? (
            <p className="rounded-xl border border-red-900 bg-red-950/40 px-4 py-3 text-sm text-red-300">
              Dictation failed: {dictation.error}
            </p>
          ) : null}
        </div>
      </section>
    </main>
  );
};

const root = document.getElementById('root');

if (!root) {
  throw new Error('Renderer root element was not found');
}

createRoot(root).render(
  <StrictMode>
    <Humm />
  </StrictMode>,
);
