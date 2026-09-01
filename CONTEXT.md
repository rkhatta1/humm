# Humm Dictation

Humm turns a deliberate press-and-hold interaction into a live transcription. Captured audio and in-app speech state remain ephemeral; a successful Final Transcript is delivered through the system clipboard.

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

**Transcript Ledger**:
The local, user-controlled history of the latest 100 non-empty Final Transcripts. Entries contain only final text and completion time; audio and Partial Transcripts are never stored. Users can copy, delete, or clear entries from Humm.
_Avoid_: Recording archive, cloud history, analytics log

**Clipboard Delivery**:
The one-time copy of a successful Final Transcript to the operating system's normal clipboard. Partial Transcripts, No Speech, and failed Dictations never replace existing clipboard content. Clipboard content lives outside Humm and remains available to other applications until the desktop or another application replaces it.
_Avoid_: Transcript Ledger, automatic insertion, primary selection

**Automatic Paste**:
An optional follow-up to successful Clipboard Delivery that asks the desktop to paste the Final Transcript into the currently focused application. It never replaces Clipboard Delivery: unavailable permission, unsupported targets, and paste failures leave the copied transcript available for manual paste.
_Avoid_: Typing simulation, guaranteed insertion, transcript delivery

**No Speech**:
A non-error Dictation outcome indicating that no usable speech was captured before release.
_Avoid_: Empty transcript, failed Dictation

**Latency Timeline**:
The relative monotonic timing markers collected during a Dictation to establish an observable performance baseline.
_Avoid_: Performance score, benchmark

**Transcript Refinement**:
An optional, user-controlled transformation of a Final Transcript that improves punctuation, capitalization, formatting, and clear dictation disfluencies before Clipboard Delivery and Transcript Ledger storage. When enabled, Refinement sends only Final Transcript text to the configured OpenRouter model; audio and Partial Transcripts remain ephemeral. When disabled, not configured, timed out, or failed, the raw Final Transcript is delivered unchanged.
_Avoid_: Required completion step, transcription
