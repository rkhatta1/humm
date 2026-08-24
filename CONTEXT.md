# Humm Dictation

Humm turns a deliberate press-and-hold interaction into a live transcription while keeping captured speech ephemeral.

## Language

**Dictation**:
One press-to-terminal-result interaction that produces either a Final Transcript or a failure.
_Avoid_: Recording, request, job

**Realtime Session**:
The single provider connection owned by one Dictation for streaming audio and receiving transcript events.
_Avoid_: Dictation, socket

**Partial Transcript**:
A mutable, non-authoritative preview of the current Dictation produced while speech is still being processed.
_Avoid_: Draft, live text

**Final Transcript**:
The authoritative text that completes a successful Dictation and replaces its Partial Transcript. It preserves every provider-finalized utterance in order; Indic-language speech is returned in Romanized Latin script, matching common typed usage.
_Avoid_: Result, completed text

**No Speech**:
A non-error Dictation outcome indicating that no usable speech was captured before release.
_Avoid_: Empty transcript, failed Dictation

**Latency Timeline**:
The relative monotonic timing markers collected during a Dictation to establish an observable performance baseline.
_Avoid_: Performance score, benchmark

**Transcript Refinement**:
An optional later transformation of a Final Transcript intended to improve readability while preserving the raw Final Transcript as the fallback.
_Avoid_: Required completion step, transcription
