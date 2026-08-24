import type {
  DictationErrorCategory,
  DictationState,
  DictationUpdate,
  LatencyTimeline,
} from '../dictation-contract.ts';
import { PCM_SAMPLE_RATE } from '../audio/pcm.ts';

export type {
  DictationErrorCategory,
  DictationState,
  DictationUpdate,
  LatencyTimeline,
} from '../dictation-contract.ts';

export type DictationProviderEvents = {
  onReady: () => void;
  onPartial: (transcript: string) => void;
  onFinal: (transcript: string) => void;
  onFailure: (category: DictationErrorCategory) => void;
};

export type DictationProviderTransport = {
  start: (
    events: DictationProviderEvents,
  ) => void | Promise<void>;
  sendAudio: (pcm: Uint8Array) => void;
  finish: () => void | Promise<void>;
  dispose: () => void;
};

type DictationSessionOptions = {
  dictationId: string;
  transport: DictationProviderTransport;
  now: () => number;
  onUpdate: (update: DictationUpdate) => void;
  startupTimeoutMs?: number;
  finalizationTimeoutMs?: number;
};

const DEFAULT_STARTUP_TIMEOUT_MS = 5_000;
const DEFAULT_FINALIZATION_TIMEOUT_MS = 5_000;
const MAX_BUFFERED_AUDIO_BYTES =
  5 * PCM_SAMPLE_RATE * Int16Array.BYTES_PER_ELEMENT;

const isTerminal = (state: DictationState) =>
  state === 'completed' || state === 'failed';

export class DictationSession {
  readonly dictationId: string;

  private readonly options: DictationSessionOptions;
  private state: DictationState = 'idle';
  private readonly timeline: LatencyTimeline = { press: 0 };
  private origin = 0;
  private partialTranscript: string | undefined;
  private finalTranscript: string | undefined;
  private error: DictationErrorCategory | undefined;
  private outcome: 'no-speech' | undefined;
  private readonly bufferedAudio: Uint8Array[] = [];
  private bufferedAudioBytes = 0;
  private expectedAudioSequence = 0;
  private hasAudio = false;
  private releaseRequested = false;
  private startupTimer: ReturnType<typeof setTimeout> | undefined;
  private finalizationTimer: ReturnType<typeof setTimeout> | undefined;
  private finishRequested = false;
  private disposed = false;

  constructor(options: DictationSessionOptions) {
    this.options = options;
    this.dictationId = options.dictationId;
  }

  async start() {
    if (this.state !== 'idle') {
      throw new Error('DictationSession already started');
    }

    this.origin = this.options.now();
    this.state = 'starting';
    this.publish();
    this.startupTimer = setTimeout(
      () => this.fail('startup'),
      this.options.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS,
    );

    try {
      await this.options.transport.start({
        onReady: this.onReady,
        onPartial: this.onPartial,
        onFinal: this.onFinal,
        onFailure: this.onFailure,
      });
    } catch {
      this.fail('startup');
    }
  }

  acceptAudio(sequence: number, pcm: Uint8Array) {
    if (
      this.disposed ||
      (this.state !== 'starting' && this.state !== 'streaming') ||
      sequence !== this.expectedAudioSequence ||
      pcm.byteLength === 0
    ) {
      return false;
    }

    const isFirstAudio = !this.hasAudio;
    this.expectedAudioSequence += 1;
    this.hasAudio = true;
    this.timeline.firstAudio ??= this.elapsed();

    if (this.state === 'starting') {
      if (
        this.bufferedAudioBytes + pcm.byteLength >
        MAX_BUFFERED_AUDIO_BYTES
      ) {
        this.fail('startup');
        return false;
      }

      const copy = pcm.slice();
      this.bufferedAudio.push(copy);
      this.bufferedAudioBytes += copy.byteLength;
      if (isFirstAudio) this.publish();
      return true;
    }

    const sent = this.sendAudio(pcm);
    if (sent && isFirstAudio) this.publish();
    return sent;
  }

  async stop() {
    if (this.state === 'idle') {
      throw new Error('DictationSession has not started');
    }

    if (this.state === 'finalizing' || isTerminal(this.state)) return;

    this.timeline.release ??= this.elapsed();
    this.releaseRequested = true;
    this.state = 'finalizing';
    this.publish();

    if (!this.hasAudio) {
      this.completeNoSpeech();
      return;
    }

    this.finalizationTimer = setTimeout(
      () => this.fail('finalization'),
      this.options.finalizationTimeoutMs ??
        DEFAULT_FINALIZATION_TIMEOUT_MS,
    );

    if (this.startupTimer) return;

    await this.finishTransport();
  }

  dispose() {
    this.disposeTransport();
  }

  failCapture() {
    this.fail('microphone');
  }

  private readonly onReady = () => {
    if (
      this.disposed ||
      (this.state !== 'starting' && this.state !== 'finalizing')
    ) {
      return;
    }

    this.clearStartupTimer();
    const bufferedAudio = this.bufferedAudio.splice(0);
    this.bufferedAudioBytes = 0;
    for (const pcm of bufferedAudio) {
      if (!this.sendAudio(pcm) || isTerminal(this.state)) return;
    }

    if (this.releaseRequested) {
      void this.finishTransport();
      return;
    }

    this.state = 'streaming';
    this.publish();
  };

  private readonly onPartial = (transcript: string) => {
    if (
      this.disposed ||
      this.state !== 'streaming' ||
      transcript.trim().length === 0
    ) {
      return;
    }

    this.partialTranscript = transcript;
    this.timeline.firstPartial ??= this.elapsed();
    this.publish();
  };

  private readonly onFinal = (transcript: string) => {
    if (this.disposed || this.state !== 'finalizing') return;

    if (transcript.trim().length === 0) {
      this.timeline.final = this.elapsed();
      this.completeNoSpeech();
      return;
    }

    this.partialTranscript = undefined;
    this.finalTranscript = transcript;
    this.timeline.final = this.elapsed();
    this.state = 'completed';
    this.publish();
    this.disposeTransport();
  };

  private readonly onFailure = (category: DictationErrorCategory) => {
    if (this.disposed) return;
    this.fail(category);
  };

  private fail(category: DictationErrorCategory) {
    if (this.state === 'idle' || isTerminal(this.state)) return;

    this.error = category;
    this.state = 'failed';
    this.publish();
    this.disposeTransport();
  }

  private sendAudio(pcm: Uint8Array) {
    try {
      this.options.transport.sendAudio(pcm);
      return true;
    } catch {
      this.fail('provider');
      return false;
    }
  }

  private async finishTransport() {
    if (this.finishRequested || this.disposed || isTerminal(this.state)) {
      return;
    }

    this.finishRequested = true;
    try {
      await this.options.transport.finish();
    } catch {
      this.fail('provider');
    }
  }

  private completeNoSpeech() {
    this.partialTranscript = undefined;
    this.finalTranscript = undefined;
    this.outcome = 'no-speech';
    this.state = 'completed';
    this.publish();
    this.disposeTransport();
  }

  private elapsed() {
    return this.options.now() - this.origin;
  }

  private publish() {
    const update: DictationUpdate = {
      dictationId: this.dictationId,
      state: this.state,
      timeline: { ...this.timeline },
    };

    if (this.partialTranscript !== undefined) {
      update.partialTranscript = this.partialTranscript;
    }
    if (this.finalTranscript !== undefined) {
      update.finalTranscript = this.finalTranscript;
    }
    if (this.outcome !== undefined) update.outcome = this.outcome;
    if (this.error !== undefined) update.error = this.error;

    this.options.onUpdate(update);
  }

  private disposeTransport() {
    if (this.disposed) return;

    this.disposed = true;
    this.clearStartupTimer();
    this.clearFinalizationTimer();
    this.bufferedAudio.length = 0;
    this.bufferedAudioBytes = 0;
    this.options.transport.dispose();
  }

  private clearStartupTimer() {
    if (!this.startupTimer) return;

    clearTimeout(this.startupTimer);
    this.startupTimer = undefined;
  }

  private clearFinalizationTimer() {
    if (!this.finalizationTimer) return;

    clearTimeout(this.finalizationTimer);
    this.finalizationTimer = undefined;
  }
}
