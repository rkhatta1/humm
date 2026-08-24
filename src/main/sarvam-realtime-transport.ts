import { net } from 'electron';

import type {
  DictationErrorCategory,
  DictationProviderEvents,
  DictationProviderTransport,
} from './dictation-session';
import { SarvamFinalTranscript } from './sarvam-final-transcript';
import { createSarvamRealtimeUrl } from './sarvam-realtime-config';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isUtteranceIndex = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

export class SarvamRealtimeTransport
  implements DictationProviderTransport
{
  private subscriptionKey: string | undefined;
  private socket: Electron.WebSocket | undefined;
  private events: DictationProviderEvents | undefined;
  private requestId: string | undefined;
  private readonly finalTranscript = new SarvamFinalTranscript();
  private ready = false;
  private finishing = false;
  private endSent = false;
  private terminal = false;
  private disposed = false;

  constructor(subscriptionKey: string | undefined) {
    this.subscriptionKey = subscriptionKey?.trim() || undefined;
  }

  start(events: DictationProviderEvents) {
    if (this.events || this.socket || this.disposed) {
      throw new Error('Sarvam Realtime Session already started');
    }

    this.events = events;
    if (!this.subscriptionKey) {
      this.fail('configuration');
      return;
    }

    try {
      const socket = new net.WebSocket(createSarvamRealtimeUrl(), {
        headers: {
          'API-SUBSCRIPTION-KEY': this.subscriptionKey,
        },
      });
      this.socket = socket;
      socket.onmessage = (event: MessageEvent<unknown>) => {
        this.handleMessage(event.data);
      };
      socket.onerror = () => this.fail('connection');
      socket.onclose = (event: CloseEvent) => {
        if (this.disposed || this.terminal) return;
        this.fail(this.closeCategory(event.code));
      };
    } catch {
      this.fail('connection');
    }
  }

  sendAudio(pcm: Uint8Array) {
    if (!this.ready || this.finishing || this.terminal || this.disposed) {
      throw new Error('Sarvam Realtime Session cannot accept audio');
    }

    this.send({
      event: 'audio_input',
      audio: Buffer.from(pcm).toString('base64'),
    });
  }

  finish() {
    if (this.finishing || this.terminal || this.disposed) return;
    if (!this.ready) {
      throw new Error('Sarvam Realtime Session is not ready');
    }

    this.finishing = true;
    this.send({ event: 'speech_end' });
    this.send({ event: 'flush' });
    this.send({ event: 'end' });
    this.endSent = true;
  }

  dispose() {
    if (this.disposed) return;

    this.disposed = true;
    this.terminal = true;
    const socket = this.socket;
    this.socket = undefined;
    this.events = undefined;
    this.subscriptionKey = undefined;
    this.requestId = undefined;
    this.finalTranscript.clear();

    if (!socket) return;

    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
    try {
      if (socket.readyState === net.WebSocket.OPEN && !this.endSent) {
        socket.send(JSON.stringify({ event: 'end' }));
      }
      if (
        socket.readyState === net.WebSocket.CONNECTING ||
        socket.readyState === net.WebSocket.OPEN
      ) {
        socket.close(1000);
      }
    } catch {
      // Cleanup remains best-effort and never exposes provider details.
    }
  }

  private handleMessage(data: unknown) {
    if (this.disposed || this.terminal) return;
    if (typeof data !== 'string') {
      this.fail('protocol');
      return;
    }

    let message: unknown;
    try {
      message = JSON.parse(data);
    } catch {
      this.fail('protocol');
      return;
    }

    if (!isRecord(message) || typeof message.event !== 'string') {
      this.fail('protocol');
      return;
    }

    switch (message.event) {
      case 'session.begin':
        this.handleSessionBegin(message);
        break;
      case 'transcript.partial':
        this.handlePartial(message);
        break;
      case 'transcript.final':
        this.handleFinal(message);
        break;
      case 'error':
        this.handleProviderError(message);
        break;
      case 'config.updated':
      case 'pong':
      case 'vad.speech_start':
      case 'vad.speech_end':
        break;
      case 'session.end':
        this.handleSessionEnd(message);
        break;
      default:
        this.fail('protocol');
    }
  }

  private handleSessionBegin(message: Record<string, unknown>) {
    if (
      this.ready ||
      typeof message.request_id !== 'string' ||
      message.request_id.length === 0
    ) {
      this.fail('protocol');
      return;
    }

    try {
      this.send({ event: 'speech_start' });
    } catch {
      this.fail('connection');
      return;
    }

    this.requestId = message.request_id;
    this.ready = true;
    this.events?.onReady();
  }

  private handlePartial(message: Record<string, unknown>) {
    if (
      !this.ready ||
      !isUtteranceIndex(message.utterance_idx) ||
      typeof message.text !== 'string'
    ) {
      this.fail('protocol');
      return;
    }

    if (message.text.trim().length > 0) {
      this.events?.onPartial(message.text);
    }
  }

  private handleFinal(message: Record<string, unknown>) {
    if (
      !this.ready ||
      !isUtteranceIndex(message.utterance_idx) ||
      typeof message.text !== 'string'
    ) {
      this.fail('protocol');
      return;
    }

    if (!this.finalTranscript.add(message.utterance_idx, message.text)) {
      this.fail('protocol');
    }
  }

  private handleSessionEnd(message: Record<string, unknown>) {
    const totalUtterances = message.total_utterances;
    if (
      !this.ready ||
      !this.finishing ||
      typeof message.request_id !== 'string' ||
      message.request_id !== this.requestId ||
      (totalUtterances !== undefined &&
        !isUtteranceIndex(totalUtterances))
    ) {
      this.fail('protocol');
      return;
    }

    const transcript = this.finalTranscript.complete(totalUtterances);
    if (transcript === undefined) {
      this.fail('protocol');
      return;
    }

    this.terminal = true;
    this.events?.onFinal(transcript);
  }

  private handleProviderError(message: Record<string, unknown>) {
    if (
      typeof message.code !== 'string' ||
      typeof message.is_fatal !== 'boolean' ||
      typeof message.message !== 'string'
    ) {
      this.fail('protocol');
      return;
    }

    const statusCode = message.status_code;
    const category =
      message.code === 'invalid_config' ||
      statusCode === 401 ||
      statusCode === 403
        ? 'configuration'
        : 'provider';
    this.fail(category);
  }

  private send(message: Record<string, unknown>) {
    const socket = this.socket;
    if (!socket || socket.readyState !== net.WebSocket.OPEN) {
      throw new Error('Sarvam Realtime Session connection is unavailable');
    }

    socket.send(JSON.stringify(message));
  }

  private fail(category: DictationErrorCategory) {
    if (this.disposed || this.terminal) return;

    this.terminal = true;
    this.events?.onFailure(category);
  }

  private closeCategory(code: number): DictationErrorCategory {
    if (code === 1003 || code === 4000) return 'configuration';
    if (code === 1006) return 'connection';
    return 'provider';
  }
}
