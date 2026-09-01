import type { OpenRouterModelOption } from '../app-contract.ts';

const OPENROUTER_MODELS_ENDPOINT =
  'https://openrouter.ai/api/v1/models?limit=500';
const MODEL_CATALOG_TIMEOUT_MS = 8_000;

let cachedModels: OpenRouterModelOption[] | undefined;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isFreePrice = (value: unknown) =>
  typeof value === 'string' && Number(value) === 0;

const parseModel = (value: unknown): OpenRouterModelOption | undefined => {
  if (!isRecord(value) || typeof value.id !== 'string') return undefined;
  const architecture = isRecord(value.architecture)
    ? value.architecture
    : undefined;
  const inputModalities = architecture?.input_modalities;
  const outputModalities = architecture?.output_modalities;
  if (
    !Array.isArray(inputModalities) ||
    !inputModalities.includes('text') ||
    !Array.isArray(outputModalities) ||
    !outputModalities.includes('text')
  ) {
    return undefined;
  }
  const pricing = isRecord(value.pricing) ? value.pricing : undefined;
  return {
    id: value.id,
    name: typeof value.name === 'string' ? value.name : value.id,
    free:
      isFreePrice(pricing?.prompt) && isFreePrice(pricing?.completion),
  };
};

export const listOpenRouterModels = async () => {
  if (cachedModels) return cachedModels;
  const response = await fetch(OPENROUTER_MODELS_ENDPOINT, {
    signal: AbortSignal.timeout(MODEL_CATALOG_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`OpenRouter model catalog returned ${response.status}`);
  }
  const payload: unknown = await response.json();
  if (!isRecord(payload) || !Array.isArray(payload.data)) {
    throw new Error('OpenRouter model catalog was malformed');
  }
  cachedModels = payload.data
    .map(parseModel)
    .filter((model): model is OpenRouterModelOption => model !== undefined)
    .sort(
      (left, right) =>
        Number(right.free) - Number(left.free) ||
        left.name.localeCompare(right.name),
    );
  return cachedModels;
};
