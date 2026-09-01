type DecryptedApiKey = {
  key: string;
  shouldReEncrypt: boolean;
};

type ResolveApiKeyOptions = {
  encryptedKey: string | undefined;
  environmentKey: string | undefined;
  removed: boolean;
  secureStorageAvailable: boolean;
  decrypt: (encryptedKey: string | undefined) => Promise<DecryptedApiKey | undefined>;
  encrypt: (key: string) => Promise<string>;
};

type ResolvedApiKey = {
  key?: string;
  encryptedKeyToPersist?: string;
};

export const resolveApiKey = async ({
  encryptedKey,
  environmentKey,
  removed,
  secureStorageAvailable,
  decrypt,
  encrypt,
}: ResolveApiKeyOptions): Promise<ResolvedApiKey> => {
  const stored = await decrypt(encryptedKey);
  if (stored) {
    return {
      key: stored.key,
      ...(stored.shouldReEncrypt && secureStorageAvailable
        ? { encryptedKeyToPersist: await encrypt(stored.key) }
        : {}),
    };
  }
  if (removed) return {};

  const key = environmentKey?.trim();
  if (!key) return {};

  return {
    key,
    ...(secureStorageAvailable
      ? { encryptedKeyToPersist: await encrypt(key) }
      : {}),
  };
};
