# First Dictation vertical slice

Status: CLOSED

## Closure

Closed on 2026-08-24 after all four slice tickets passed automated, packaged, and live-provider verification. Final user acceptance confirmed that a roughly 30-second Dictation produced the complete Romanized, multi-utterance Final Transcript; no provider-finalized segment was dropped.

## Problem Statement

Humm does not yet prove its core promise: turning a deliberate press-and-hold interaction into a timely, reliable transcript. The current Electron application is only a scaffold. We need an observable end-to-end baseline that captures microphone audio, streams it securely to Sarvam, shows live progress, and produces one authoritative result without committing prematurely to global desktop integration or transcript refinement.

## Solution

Add an in-window press-and-hold Dictation interaction. While held, Humm captures microphone audio, converts it to Sarvam's supported streaming format, and sends it through a main-process-owned Realtime Session. The window shows Partial Transcripts during speech and replaces them with the Final Transcript after release. It also exposes lifecycle state, categorized failures, and a Latency Timeline so the real baseline can be evaluated before optimizing it.

## User Stories

1. As a Humm user, I want to hold one visible control to dictate, so that the capture interaction is deliberate and understandable.
2. As a Humm user, I want releasing the control to end my Dictation, so that I control the speech boundary directly.
3. As a keyboard user, I want Space or Enter to behave like press-and-hold, so that the first slice is operable without a pointer.
4. As a Humm user, I want pointer cancellation or loss of window focus to end capture safely, so that the microphone is not left active accidentally.
5. As a Humm user, I want the microphone to activate only after I press, so that Humm does not listen while idle.
6. As a Humm user, I want microphone tracks stopped after release or failure, so that capture remains ephemeral.
7. As a Humm user, I want only one Dictation active at a time, so that audio and transcripts cannot cross between interactions.
8. As a Humm user, I want a new press to clear the previous transcript and diagnostics, so that I can tell which output belongs to the current Dictation.
9. As a Humm user, I want visible startup and streaming states, so that I know whether Humm is connecting or listening.
10. As a Humm user, I want Partial Transcripts while speaking, so that I receive immediate feedback that speech is being understood.
11. As a Humm user, I want the Final Transcript to replace the mutable preview, so that the authoritative output is unambiguous.
12. As a Humm user, I want Hinglish and Indic-language speech detected automatically and the Final Transcript Romanized in Latin script, so that output matches how I type without requiring language selection.
13. As a Humm user, I want release to flush the remaining speech, so that trailing words are not silently lost.
14. As a Humm user, I want a clear No Speech outcome when I release without usable speech, so that silence is not presented as an application failure.
15. As a Humm user, I want finalization to stop waiting after a bounded period, so that a stalled provider cannot leave the UI hanging indefinitely.
16. As a Humm user, I want microphone, configuration, connection, provider, protocol, and finalization failures distinguished, so that I can understand what prevented transcription.
17. As a Humm user, I want a failed Dictation to end cleanly, so that the next press can start a fresh attempt.
18. As a Humm user, I want release during startup honored, so that Humm never continues listening merely because connection setup was incomplete.
19. As a Humm user, I want speech captured during connection startup retained briefly, so that my opening words are not lost to network setup.
20. As a Humm user, I want startup to fail after a bounded period, so that buffered microphone audio is not retained indefinitely.
21. As a Humm user, I want late events from an earlier Dictation ignored, so that stale provider output cannot overwrite the current result.
22. As a Humm user, I want the application to remain usable when the Sarvam credential is absent, so that configuration problems are explicit rather than crashes.
23. As a Humm user, I want the Dictation control disabled when Sarvam is not configured, so that an impossible interaction is not offered.
24. As a privacy-conscious user, I want my Sarvam credential confined to the Electron main process, so that renderer content cannot access it.
25. As a privacy-conscious user, I want captured audio and transcripts kept in memory only, so that this slice creates no local history.
26. As a privacy-conscious user, I want speech content excluded from logs, so that diagnostics do not become hidden persistence.
27. As a Humm developer, I want relative lifecycle timings for press, first audio, first partial, release, and final output, so that baseline latency is observable.
28. As a Humm developer, I want all timing markers derived from a monotonic clock, so that wall-clock changes cannot corrupt latency measurements.
29. As a Humm developer, I want Sarvam protocol details isolated behind the DictationSession boundary, so that the application lifecycle remains easy to reason about.
30. As a Humm developer, I want deterministic audio conversion, so that the provider always receives mono 16 kHz linear16 PCM.
31. As a Humm developer, I want real provider entitlement verified with actual speech, so that a mocked success does not conceal an unusable account.
32. As a Humm developer, I want raw Sarvam output preserved in this slice, so that future Transcript Refinement can be judged against a measured baseline.

## Implementation Decisions

- A Dictation is one press-to-terminal-result lifecycle. Its states are `idle`, `starting`, `streaming`, `finalizing`, and either `completed` or `failed`. No two Dictations may overlap.
- The renderer owns microphone acquisition and Web Audio processing. It acquires the microphone on press and stops every track after release, terminal failure, cancellation, blur, or application shutdown.
- A dedicated AudioWorklet downmixes input, resamples it, encodes signed 16-bit little-endian PCM, and emits approximately 40 ms mono 16 kHz chunks.
- Microphone acquisition and Realtime Session startup begin concurrently. Converted audio may be buffered in memory for up to five seconds until the provider session is ready, then drained in order. Startup timeout or failure wipes the buffer.
- Release during startup is latched. If usable audio was captured, the Dictation finalizes once startup permits it; otherwise it terminates as No Speech. It must not leave an orphaned Realtime Session.
- Pointer capture provides reliable hold semantics. Pointer, Space, and Enter feed the same lifecycle rather than separate interaction modes. This slice does not support toggle-to-record behavior.
- The preload exposes a narrow typed bridge. Start and stop are request-response operations; audio delivery is one-way. A MessagePort transport is intentionally deferred until evidence shows normal IPC is inadequate.
- The main process validates the sending web contents, top-level frame, and Dictation identity for every IPC operation. Audio or commands from stale or unknown Dictations are rejected.
- The main process owns one `DictationSession` per active Dictation. Its public behavior is limited to starting, accepting ordered audio, stopping, and emitting state, transcript, timing, and categorized error events.
- Sarvam is implemented directly with a thin WebSocket client. No Sarvam SDK or generalized provider abstraction is introduced.
- The Realtime Session uses Sarvam's realtime speech-to-text endpoint with `saaras:v3-realtime`, automatic language detection, `balanced` streaming, `translit` mode, mono 16 kHz linear16 audio, and manual endpointing. Sarvam applies the mode to Final Transcripts; Partial Transcripts remain provider-native plain transcription.
- The Sarvam subscription key is loaded from encrypted app state, with a legacy environment fallback that migrates into secure storage when available. It is sent from the main process in the provider-required header, never crosses into preload or renderer state, and is never logged.
- If the key is absent, the renderer receives only a non-secret `not configured` capability state. The application loads normally and disables Dictation initiation.
- Audio chunks are sent in order as provider `audio_input` events. Provider Final Transcripts are collected by `utterance_idx`, including finals emitted before release. Release sends manual `speech_end`, `flush`, and graceful `end`; `session.end` confirms the utterance count before the ordered segments become one authoritative Final Transcript.
- Finalization has a five-second timeout. A confirmed absence of usable speech yields No Speech; provider, transport, protocol, and timeout problems yield categorized failures.
- A successful Dictation requires a real provider Final Transcript. Partial-only output or apparent connectivity is not considered completion.
- There is no automatic reconnect within a Dictation. A broken Realtime Session fails terminally; the next press creates a completely new Dictation and connection.
- Every cross-boundary command and event carries a unique Dictation identifier. Events arriving after a terminal state, or for any non-current identifier, are ignored.
- The diagnostic UI displays current state, the mutable Partial Transcript, the authoritative Final Transcript, the Latency Timeline, and a sanitized error category. Starting a new Dictation clears the prior view.
- The Latency Timeline records relative monotonic markers including press, first audio, first partial, release, and final. It is an observability baseline, not a performance target for this slice.
- Audio, transcript content, and the Latency Timeline remain process-memory-only. Speech content is excluded from logs. Closing Humm clears the data naturally.
- Electron keeps context isolation and renderer sandboxing enabled with Node integration disabled. Microphone permission is allowed only for Humm's own trusted renderer; other permission requests, navigation, and new-window creation are denied.
- Transcript Refinement is deferred. The Final Transcript in this slice is raw Sarvam output; no OpenRouter credential, model dependency, or synchronous LLM latency is added.
- Main-process cleanup makes a best effort to stop capture/session resources during window or application shutdown. There is no separate discard action in this slice.

## Testing Decisions

- Tests assert externally observable lifecycle behavior rather than private methods, WebSocket implementation details, React structure, or exact event-listener wiring.
- The primary and highest test seam is the public `DictationSession` behavior with a fake provider transport. A small set of tests covers ordered startup buffering and draining, partial-to-final success, release during startup, No Speech, finalization timeout, provider failure without reconnect, stale-event rejection, and terminal cleanup.
- Additional pure seams cover PCM conversion and Sarvam Final Transcript assembly. Deterministic fixtures cover downmixing, resampling, linear16 encoding, chunk ordering, representative edge values, ordered multi-utterance assembly, and rejection of missing or conflicting final segments.
- Typed contracts should make invalid lifecycle events and renderer access to credentials difficult to express; typechecking and linting are required verification steps.
- IPC sender validation, microphone permission behavior, hold interactions, window blur, and UI rendering are verified manually in the packaged-shaped Electron application for this first slice. Automated UI tests are deferred until the interaction stabilizes.
- A manual real-speech check must demonstrate at least one Partial Transcript and one Final Transcript using the funded Sarvam account. It must include a Hinglish or Indic-language sample, verify trailing words after release, inspect the Latency Timeline, and confirm that microphone capture ends.
- The starter repository contains no prior automated test patterns. These tests establish the minimal precedent; they should not introduce broad test infrastructure beyond what these two seams require.

## Out of Scope

- Global shortcuts, Wayland portal integration, system-wide text insertion, overlay positioning, tray behavior, settings UI, onboarding, and packaging/distribution polish.
- Toggle recording, multiple simultaneous Dictations, transcript history, persistence, analytics, content logging, or recovery of a prior Dictation after restart.
- Mid-Dictation reconnect, provider failover, generalized speech-provider abstractions, automatic language selection UI, or changing Sarvam's endpointing strategy.
- Transcript Refinement or any OpenRouter/LLM integration, model evaluation, prompt design, refined-text presentation, or storage of raw-versus-refined variants.
- Aggressive latency optimization, warm microphones, persistent provider connections, MessagePort audio transport, chunk-size experimentation, or formal performance targets.
- Discard/cancel semantics beyond treating pointer cancellation, focus loss, and shutdown as a safe release/finalization signal.
- Broad automated UI, IPC, or live-provider test suites.

## Further Notes

- Baseline reliability precedes latency tuning. The Latency Timeline exists to reveal the real bottleneck before optimization work is proposed.
- Sarvam realtime entitlement remains an external acceptance dependency. A provider close with an entitlement-related error blocks real completion even if local tests pass.
- The provider protocol was checked against the current [Sarvam realtime streaming guide](https://docs.sarvam.ai/api/api-guides-tutorials/speech-to-text/realtime-streaming) and [WebSocket reference](https://docs.sarvam.ai/api-reference/speech-to-text/transcribe/realtime/ws).
- Electron security behavior should remain consistent with the current [Electron security checklist](https://www.electronjs.org/docs/latest/tutorial/security).
- OpenRouter free models may be evaluated in a later Transcript Refinement slice, but they are not a reliability dependency for Dictation completion.
