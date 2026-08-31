import {
  StrictMode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { createRoot } from 'react-dom/client';

import type { DictationState, DictationUpdate } from './dictation-contract';
import './index.css';
import { MicrophoneCapture } from './renderer/microphone-capture';
import {
  getOverlayPresentation,
  measureLinear16Level,
  type OverlayPresentation,
} from './renderer/overlay-model';

type WaveformBarStyle = CSSProperties & {
  '--wave-scale': number;
};

const AUTO_PASTE_STORAGE_KEY = 'humm:auto-paste';
const WAVEFORM_PROFILE = [
  0.42, 0.72, 0.55, 0.92, 0.64, 1, 0.58, 0.82, 0.48, 0.7, 0.38,
];

const isTerminal = (state: DictationState) =>
  state === 'completed' || state === 'failed';

const presentationLabel = (presentation: OverlayPresentation) => {
  switch (presentation.kind) {
    case 'listening':
      return 'Listening';
    case 'processing':
      return 'Processing';
    case 'success':
      return 'Dictation complete';
    case 'failure':
      return 'Dictation failed. Try again';
    case 'hidden':
      return '';
  }
};

const Waveform = ({
  level,
  processing,
}: {
  level: number;
  processing: boolean;
}) => (
  <div
    aria-hidden="true"
    className="waveform"
    data-processing={processing}
  >
    {WAVEFORM_PROFILE.map((weight, index) => {
      const scale = processing
        ? 0.14 + weight * 0.13
        : 0.16 + level * weight * 0.84;
      const style: WaveformBarStyle = { '--wave-scale': scale };

      return <span className="waveform__bar" key={index} style={style} />;
    })}
  </div>
);

const CheckGlyph = () => (
  <svg
    aria-hidden="true"
    className="state-glyph"
    fill="none"
    viewBox="0 0 24 24"
  >
    <circle cx="12" cy="12" r="9.25" />
    <path d="m7.75 12.15 2.65 2.65 5.85-6.05" />
  </svg>
);

const FailureGlyph = () => (
  <svg
    aria-hidden="true"
    className="state-glyph"
    fill="none"
    viewBox="0 0 24 24"
  >
    <circle cx="12" cy="12" r="9.25" />
    <path d="m8.75 8.75 6.5 6.5m0-6.5-6.5 6.5" />
  </svg>
);

const OverlayContent = ({
  level,
  presentation,
}: {
  level: number;
  presentation: OverlayPresentation;
}) => {
  switch (presentation.kind) {
    case 'listening':
      return (
        <>
          <span aria-hidden="true" className="listening-dot" />
          <Waveform level={level} processing={false} />
        </>
      );
    case 'processing':
      return <Waveform level={0} processing />;
    case 'success':
      return (
        <span className="state-mark state-mark--success">
          <CheckGlyph />
        </span>
      );
    case 'failure':
      return (
        <span className="failure-state">
          <span className="state-mark state-mark--failure">
            <FailureGlyph />
          </span>
          <span>Try again</span>
        </span>
      );
    case 'hidden':
      return null;
  }
};

const HummOverlay = () => {
  const [available, setAvailable] = useState(false);
  const [dictation, setDictation] = useState<DictationUpdate>();
  const [dismissedDictationId, setDismissedDictationId] = useState<string>();
  const [level, setLevel] = useState(0);
  const activeHold = useRef<string | undefined>(undefined);
  const activeCapture = useRef<
    { dictationId: string; capture: MicrophoneCapture } | undefined
  >(undefined);

  const stopCapture = useCallback((dictationId?: string) => {
    const current = activeCapture.current;
    if (!current || (dictationId && current.dictationId !== dictationId)) return;

    activeCapture.current = undefined;
    current.capture.stop();
    setLevel(0);
  }, []);

  useEffect(() => {
    let active = true;

    window.humm.getReadiness().then(
      (readiness) => {
        if (active) setAvailable(readiness.dictation.available);
      },
      () => {
        if (active) setAvailable(false);
      },
    );

    return () => {
      active = false;
    };
  }, []);

  const setAutoPaste = useCallback(async (enabled: boolean) => {
    if (!enabled) {
      try {
        localStorage.removeItem(AUTO_PASTE_STORAGE_KEY);
      } catch {
        // Preference persistence is best-effort.
      }
      await window.humm.setAutoPasteEnabled(false).catch(() => undefined);
      return;
    }

    const status = await window.humm
      .setAutoPasteEnabled(true)
      .catch(() => 'unavailable' as const);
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
      // Automatic Paste remains disabled when storage is unavailable.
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

  const showFailure = useCallback(
    (dictationId: string, error: 'microphone' | 'startup') => {
      stopCapture(dictationId);
      setDictation((current) => {
        if (
          current?.dictationId !== dictationId ||
          isTerminal(current.state)
        ) {
          return current;
        }

        if (activeHold.current === dictationId) {
          activeHold.current = undefined;
        }
        return { ...current, state: 'failed', error };
      });
    },
    [stopCapture],
  );

  const beginHold = useCallback(() => {
    if (!available || activeHold.current) return;

    const dictationId = crypto.randomUUID();
    activeHold.current = dictationId;
    setDismissedDictationId(undefined);
    setLevel(0);
    setDictation({
      dictationId,
      state: 'starting',
      timeline: { press: 0 },
    });

    const capture = new MicrophoneCapture({
      dictationId,
      onAudio: (audio) => {
        if (activeCapture.current?.dictationId === dictationId) {
          setLevel(measureLinear16Level(audio.pcm));
        }
        window.humm.sendAudio(audio);
      },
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
  }, [available, showFailure]);

  const endHold = useCallback(() => {
    const dictationId = activeHold.current;
    if (!dictationId) return;

    stopCapture(dictationId);
    activeHold.current = undefined;
    setDictation((current) =>
      current?.dictationId === dictationId && !isTerminal(current.state)
        ? { ...current, state: 'finalizing' }
        : current,
    );
    void window.humm
      .stopDictation({ dictationId })
      .catch(() => showFailure(dictationId, 'startup'));
  }, [showFailure, stopCapture]);

  useEffect(
    () =>
      window.humm.onGlobalShortcut((transition) => {
        if (transition === 'pressed') {
          beginHold();
          return;
        }

        endHold();
      }),
    [beginHold, endHold],
  );

  useEffect(() => {
    const handlePageHide = () => stopCapture();
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      stopCapture();
    };
  }, [stopCapture]);

  const presentation = useMemo(
    () => getOverlayPresentation(dictation),
    [dictation],
  );
  const visible =
    presentation.kind !== 'hidden' &&
    dictation?.dictationId !== dismissedDictationId;

  useEffect(() => {
    if (!dictation || !('dismissAfterMs' in presentation)) return;

    const timer = window.setTimeout(
      () => setDismissedDictationId(dictation.dictationId),
      presentation.dismissAfterMs,
    );
    return () => window.clearTimeout(timer);
  }, [dictation, presentation]);

  return (
    <main
      className="overlay-shell"
      data-state={presentation.kind}
      data-visible={visible}
    >
      <section
        aria-hidden={!visible}
        className="overlay-pill"
        role="presentation"
      >
        <OverlayContent level={level} presentation={presentation} />
      </section>
      <span aria-live="polite" className="sr-only">
        {visible ? presentationLabel(presentation) : ''}
      </span>
    </main>
  );
};

const root = document.getElementById('root');

if (!root) {
  throw new Error('Renderer root element was not found');
}

createRoot(root).render(
  <StrictMode>
    <HummOverlay />
  </StrictMode>,
);
