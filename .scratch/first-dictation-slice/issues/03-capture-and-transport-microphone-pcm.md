# 03 — Capture and transport microphone PCM

**What to build:** Replace simulated input with ephemeral microphone capture that reaches the active Dictation as deterministic, provider-ready PCM. Preserve opening speech while startup is in flight and always stop capture when the hold interaction ends.

**Blocked by:** 02 — Drive one simulated Dictation end-to-end.

**Status:** CLOSED

- [x] Press acquires the microphone; release, pointer cancellation, window blur, failure, window close, and application shutdown stop every microphone track.
- [x] Pointer capture prevents an ordinary pointer drift from accidentally losing hold semantics.
- [x] Captured audio is downmixed, resampled, and encoded as mono 16 kHz signed little-endian linear16 PCM in approximately 40 ms ordered chunks.
- [x] Audio delivery across preload is one-way and associated with the current Dictation; stale or unknown audio is rejected.
- [x] Microphone acquisition and session startup begin concurrently, with converted PCM buffered in memory for at most five seconds and drained in order when ready.
- [x] Startup timeout or failure wipes buffered audio and releases capture resources.
- [x] Release during startup is latched: usable captured audio finalizes when possible, while no usable audio produces the non-error No Speech outcome.
- [x] The Latency Timeline adds a first-audio marker while audio and timing data remain memory-only and speech content never enters logs.
- [x] Deterministic PCM fixtures cover downmixing, resampling, linear16 edge values, chunk ordering, and representative input sample rates.
- [x] Typecheck and lint pass, and microphone activation/deactivation is manually verifiable in Electron.

## Verification

- `pnpm test`: 20 passing tests.
- `pnpm typecheck` and `pnpm lint`: pass.
- Node 24 Forge package: pass; the ASAR contains production bundles, the emitted PCM worklet, and `package.json` only.
- Packaged Electron with Chromium's fake microphone: press produced a live audio track and `firstAudio`; release, pointer-up after drift, window blur, and forced worklet failure changed acquired tracks to `ended`.
- Forced capture failure surfaced only the sanitized `microphone` category. Source review found no logging or ticket 04 WebSocket behavior.
