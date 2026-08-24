import type {
  DictationAudio,
  DictationFailure,
  DictationReadiness,
} from '../dictation-contract.ts';
import { PCM_CHUNK_BYTES } from '../audio/pcm.ts';

export type RendererContext = {
  webContentsId: number;
  frameUrl: string;
  isTopLevel: boolean;
};

export type MicrophonePermissionRequest = RendererContext & {
  permission: string;
  mediaTypes: readonly string[];
};

type SecurityPolicyOptions = {
  trustedWebContentsId: number;
  trustedRendererUrl: string;
};

type DictationMessage = {
  dictationId: string;
};

const DICTATION_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class IpcSecurityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IpcSecurityError';
  }
}

export const getDictationReadiness = (
  subscriptionKey: string | undefined,
): DictationReadiness =>
  subscriptionKey?.trim()
    ? { dictation: { available: true } }
    : { dictation: { available: false, reason: 'not-configured' } };

export const createSecurityPolicy = ({
  trustedWebContentsId,
  trustedRendererUrl,
}: SecurityPolicyOptions) => {
  const isTrustedRenderer = (context: RendererContext) =>
    context.webContentsId === trustedWebContentsId &&
    context.isTopLevel &&
    context.frameUrl === trustedRendererUrl;

  const assertTrustedRenderer = (context: RendererContext) => {
    if (!isTrustedRenderer(context)) {
      throw new IpcSecurityError('Untrusted IPC sender');
    }
  };

  const parseDictationMessage = (message: unknown): DictationMessage => {
    if (
      typeof message !== 'object' ||
      message === null ||
      Array.isArray(message) ||
      Object.getPrototypeOf(message) !== Object.prototype
    ) {
      throw new IpcSecurityError('Malformed Dictation message');
    }

    const keys = Object.keys(message);
    const dictationId = Reflect.get(message, 'dictationId');

    if (
      keys.length !== 1 ||
      keys[0] !== 'dictationId' ||
      typeof dictationId !== 'string' ||
      !DICTATION_ID_PATTERN.test(dictationId)
    ) {
      throw new IpcSecurityError('Malformed Dictation message');
    }

    return { dictationId };
  };

  const parseKnownDictationMessage = (
    message: unknown,
    currentDictationId: string | undefined,
  ): DictationMessage => {
    const parsed = parseDictationMessage(message);

    if (
      !currentDictationId ||
      parsed.dictationId !== currentDictationId
    ) {
      throw new IpcSecurityError('Unknown Dictation identity');
    }

    return parsed;
  };

  const parseKnownAudioMessage = (
    message: unknown,
    currentDictationId: string | undefined,
  ): DictationAudio => {
    if (!isPlainObject(message)) {
      throw new IpcSecurityError('Malformed Dictation audio');
    }

    const { dictationId } = parseKnownDictationIdentity(
      message,
      currentDictationId,
    );
    const keys = Object.keys(message);
    const sequence = Reflect.get(message, 'sequence');
    const pcm = Reflect.get(message, 'pcm');

    if (
      keys.length !== 3 ||
      !keys.includes('dictationId') ||
      !keys.includes('sequence') ||
      !keys.includes('pcm') ||
      typeof sequence !== 'number' ||
      !Number.isSafeInteger(sequence) ||
      sequence < 0 ||
      !(pcm instanceof ArrayBuffer) ||
      pcm.byteLength !== PCM_CHUNK_BYTES
    ) {
      throw new IpcSecurityError('Malformed Dictation audio');
    }

    return { dictationId, sequence, pcm };
  };

  const parseKnownFailureMessage = (
    message: unknown,
    currentDictationId: string | undefined,
  ): DictationFailure => {
    if (!isPlainObject(message)) {
      throw new IpcSecurityError('Malformed Dictation failure');
    }

    const { dictationId } = parseKnownDictationIdentity(
      message,
      currentDictationId,
    );
    const keys = Object.keys(message);
    const error = Reflect.get(message, 'error');

    if (
      keys.length !== 2 ||
      !keys.includes('dictationId') ||
      !keys.includes('error') ||
      error !== 'microphone'
    ) {
      throw new IpcSecurityError('Malformed Dictation failure');
    }

    return { dictationId, error };
  };

  const allowsMicrophone = (request: MicrophonePermissionRequest) =>
    isTrustedRenderer(request) &&
    request.permission === 'media' &&
    request.mediaTypes.length === 1 &&
    request.mediaTypes[0] === 'audio';

  return {
    assertTrustedRenderer,
    parseDictationMessage,
    parseKnownDictationMessage,
    parseKnownAudioMessage,
    parseKnownFailureMessage,
    allowsMicrophone,
  };
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  Object.getPrototypeOf(value) === Object.prototype;

const parseKnownDictationIdentity = (
  message: Record<string, unknown>,
  currentDictationId: string | undefined,
) => {
  const dictationId = Reflect.get(message, 'dictationId');

  if (
    typeof dictationId !== 'string' ||
    !DICTATION_ID_PATTERN.test(dictationId) ||
    !currentDictationId ||
    dictationId !== currentDictationId
  ) {
    throw new IpcSecurityError('Unknown Dictation identity');
  }

  return { dictationId };
};
