import type { HummAppBridge } from './app-contract';

export const HUMM_IPC_CHANNELS = {
  getReadiness: 'humm:get-readiness',
  startDictation: 'humm:start-dictation',
  stopDictation: 'humm:stop-dictation',
  failDictation: 'humm:fail-dictation',
  dictationAudio: 'humm:dictation-audio',
  dictationUpdate: 'humm:dictation-update',
  globalShortcut: 'humm:global-shortcut',
} as const;

export type ShortcutTransition = 'pressed' | 'released';

export type DictationReadiness =
  | { dictation: { available: true } }
  | { dictation: { available: false; reason: 'not-configured' } };

export type DictationState =
  | 'idle'
  | 'starting'
  | 'streaming'
  | 'finalizing'
  | 'completed'
  | 'failed';

export type DictationErrorCategory =
  | 'microphone'
  | 'configuration'
  | 'connection'
  | 'provider'
  | 'protocol'
  | 'startup'
  | 'finalization';

export type LatencyTimeline = {
  press: number;
  firstAudio?: number;
  firstPartial?: number;
  release?: number;
  final?: number;
};

export type DictationCommand = {
  dictationId: string;
};

export type DictationAudio = DictationCommand & {
  sequence: number;
  pcm: ArrayBuffer;
};

export type DictationFailure = DictationCommand & {
  error: 'microphone';
};

export type DictationUpdate = DictationCommand & {
  state: DictationState;
  partialTranscript?: string;
  finalTranscript?: string;
  outcome?: 'no-speech';
  timeline: LatencyTimeline;
  error?: DictationErrorCategory;
};

export type HummBridge = HummAppBridge & {
  getReadiness: () => Promise<DictationReadiness>;
  startDictation: (command: DictationCommand) => Promise<void>;
  stopDictation: (command: DictationCommand) => Promise<void>;
  failDictation: (failure: DictationFailure) => Promise<void>;
  sendAudio: (audio: DictationAudio) => void;
  onDictationUpdate: (
    listener: (update: DictationUpdate) => void,
  ) => () => void;
  onGlobalShortcut: (
    listener: (transition: ShortcutTransition) => void,
  ) => () => void;
};
