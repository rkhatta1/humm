# 04 — Complete reliable Sarvam Dictation

**What to build:** Turn captured microphone audio into live and final text through a main-process-owned Sarvam Realtime Session. The user receives raw provider transcription or a clear terminal outcome, while failures cleanly release resources and permit a fresh next Dictation.

**Blocked by:** 03 — Capture and transport microphone PCM.

**Status:** CLOSED

- [x] One direct WebSocket connection is created per Dictation using Sarvam's current realtime endpoint, `saaras:v3-realtime`, automatic language detection, `balanced` streaming, `translit` mode, mono 16 kHz linear16 audio, and manual endpointing.
- [x] The main process sends the subscription key through the provider-required header; the key never crosses into renderer-visible state or logs.
- [x] Ordered PCM chunks are transmitted as provider audio-input events and provider Partial Transcripts update the current Dictation only.
- [x] Provider Final Transcripts are collected by utterance index. Release sends speech-end, flush, and graceful end; session completion confirms every utterance before their ordered text is rendered as the authoritative Final Transcript.
- [x] Successful completion requires a real Final Transcript; partial-only output and apparent connectivity do not count as success.
- [x] Finalization stops after five seconds. No Speech remains a non-error outcome, while microphone, configuration, connection, provider, protocol, startup, and finalization problems surface as sanitized categories.
- [x] A broken Realtime Session fails without reconnecting; all resources and buffers are cleared, and the next press starts a fresh connection.
- [x] Late provider events, repeated terminal events, and events for an older Dictation are ignored.
- [x] Public `DictationSession` tests cover ordered buffer draining, release during startup, No Speech, provider failure, finalization timeout, no reconnect, stale events, and terminal cleanup through a fake transport.
- [x] A real-speech manual check produces at least one Partial Transcript and one Final Transcript, includes Hinglish or another Indic-language sample, preserves trailing words after release, and confirms microphone/session cleanup.
- [x] The Latency Timeline exposes press, first audio, first partial, release, and final markers for the real flow; typecheck and lint pass.

## Verification

- `pnpm test`: 26 passing tests, including ordered multi-utterance Final Transcript assembly and rejection of missing/conflicting segments; `pnpm typecheck` and `pnpm lint`: pass.
- Node 24.9.0 Forge packaging passes. The ASAR contains production bundles, the emitted PCM worklet, and `package.json` only; hardened Electron fuses remain applied.
- Renderer and preload production bundles contain no Sarvam endpoint, credential-header, or environment-variable identifiers.
- Funded Sarvam Hindi speech produced Partial and authoritative Final Transcripts. A timed pass recorded press `0.0 ms`, first audio `129.5 ms`, first partial `1166.8 ms`, release `4000.5 ms`, and final `4392.2 ms`; the final grew beyond the last pre-release partial and the microphone track ended.
- A fresh next Dictation completed through a new Realtime Session with all five timeline markers and an ended microphone track.
- User acceptance confirmed a roughly 30-second real Dictation preserved the complete Romanized, multi-utterance Final Transcript after the configuration and final-segment aggregation corrections.
