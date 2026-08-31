# Clipboard Delivery

Status: IMPLEMENTED; live acceptance passed

## Live acceptance

Accepted on Ubuntu GNOME 46 Wayland on 2026-08-31. With Humm unfocused, a
Ctrl+Shift+Space Dictation completed and its exact Final Transcript was
available to paste in another application. This specifically validates the
native Wayland adapter that replaced Electron's focus-bound clipboard write.

## Scope

This slice copies each successful Final Transcript once to the operating
system's normal clipboard. It does not copy Partial Transcripts, No Speech, or
failed Dictations. It does not maintain history, write Linux primary selection,
or insert text into another application.

## Seam and lifecycle

`src/main/clipboard-delivery.ts` owns the single `accept(update)` interface. It
accepts the existing authoritative `DictationUpdate` contract and delegates an
eligible transcript to an injected clipboard writer. Tests inject an in-memory
writer.

`src/main/system-clipboard-writer.ts` selects the platform adapter. GNOME
Wayland rejects Electron clipboard ownership while Humm lacks keyboard focus,
even though Electron reads its own write back successfully. On Wayland, Humm
therefore sends the transcript only through stdin to `/usr/bin/wl-copy`; it
never places speech in command arguments. Other sessions use Electron's
main-process `clipboard.writeText`.

Main invokes the delivery seam only after validating that an update belongs to
the active Dictation and renderer. Delivery requires `state === 'completed'`
and a non-empty `finalTranscript`. The original transcript is copied exactly;
whitespace is used only to reject empty output.

Each Dictation is attempted at most once. Writes are serialized so a later
Final Transcript cannot overtake an earlier asynchronous adapter. A clipboard
failure resolves as `failed`, does not disrupt Dictation completion or renderer
updates, and does not prevent the next Dictation from copying.

## Privacy boundary

Humm does not retain transcript history. The normal system clipboard is an
explicit external delivery boundary: its contents can be read by other desktop
applications and can remain after Humm closes until overwritten by the desktop
or another application. Transcript text and clipboard errors are not logged.

Electron API reference:
https://www.electronjs.org/docs/latest/api/clipboard

## Verification boundary

Automated tests prove final-only eligibility, exact-text delivery, platform
adapter selection, one attempt per Dictation, failure isolation, and recovery
on the next Dictation. A deterministic GNOME Wayland probe also proved that
unfocused Electron ownership fails while `wl-copy` succeeds. Live acceptance
confirmed that a completed unfocused Dictation can be pasted into another
application. No Speech/failure clipboard preservation remains automated rather
than separately live-accepted.
