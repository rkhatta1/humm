# First Dictation slice decisions

Date: 2026-08-24

- Canonical spec: `docs/codebase/first-dictation-slice.md`.
- One manually held Dictation owns one Sarvam Realtime Session and follows `idle -> starting -> streaming -> finalizing -> completed|failed`.
- Renderer captures and converts audio; main owns Sarvam, credentials, lifecycle, and provider events.
- Sarvam baseline: `saaras:v3-realtime`, language `auto`, `balanced`, `translit`, manual endpointing, mono 16 kHz linear16, about 40 ms chunks. Sarvam transliterates Final Transcripts only; Partial Transcripts remain provider-native plain transcription.
- Mic and provider startup run concurrently; ordered PCM may buffer for at most five seconds. Release during startup is latched.
- No reconnect, persistence, content logs, overlapping Dictations, provider abstraction, or Transcript Refinement in this slice.
- Approved tests: public `DictationSession` behavior with a fake transport, plus pure PCM conversion fixtures. Real speech remains a required manual acceptance check.
- Security: narrow typed preload; validate IPC sender/frame/Dictation ID; allow microphone only for the trusted renderer; deny other permissions, navigation, and new windows.
- OpenRouter refinement is a later optional slice. Raw Final Transcript must remain a fallback; do not make a free model a completion dependency.

## 2026-08-24 — Reliable Sarvam Realtime Session

- `src/main/sarvam-realtime-transport.ts` owns one direct Electron `net.WebSocket` per Dictation. It uses the current Sarvam realtime endpoint and main-only credential header with `saaras:v3-realtime`, auto language detection, balanced/translit/manual, and mono 16 kHz linear16 settings. The pure URL configuration lives in `src/main/sarvam-realtime-config.ts` and is regression-tested.
- Manual turns send `speech_start` before ordered audio, then `speech_end`, `flush`, and graceful `end` on release. Every schema-valid Final Transcript is retained by `utterance_idx`, including pre-release finals; matching `session.end` confirms the utterance count before one ordered Final Transcript completes the Dictation.
- `DictationSession` bounds finalization at five seconds, treats a valid empty final as No Speech, ignores disposed/late callbacks, and exposes sanitized microphone/configuration/connection/provider/protocol/startup/finalization categories.
- Current ticket 04 verification: 26 tests, typecheck, lint, Node 24.9.0 Forge package, ASAR/fuse/bundle-boundary checks, funded Hindi speech with Partial and Final Transcripts, trailing-word growth after release, ended microphone tracks, and a successful fresh next Dictation. User acceptance on 2026-08-24 confirmed a roughly 30-second real Dictation preserved the complete Romanized, multi-utterance Final Transcript; all first-slice tickets are closed.
