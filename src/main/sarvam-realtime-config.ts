const SARVAM_REALTIME_ENDPOINT =
  'wss://api.sarvam.ai/speech-to-text-realtime/ws';

export const createSarvamRealtimeUrl = () => {
  const url = new URL(SARVAM_REALTIME_ENDPOINT);
  url.searchParams.set('language_code', 'auto');
  url.searchParams.set('model', 'saaras:v3-realtime');
  url.searchParams.set('stream_type', 'balanced');
  url.searchParams.set('mode', 'translit');
  url.searchParams.set('endpointing', 'manual');
  url.searchParams.set('encoding', 'linear16');
  url.searchParams.set('sample_rate', '16000');
  return url.href;
};
