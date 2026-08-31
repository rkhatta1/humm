# Clipboard Delivery

Status: Clipboard Delivery accepted; Automatic Paste implemented, live acceptance pending

## Live acceptance

Accepted on Ubuntu GNOME 46 Wayland on 2026-08-31. With Humm unfocused, a
Ctrl+Shift+Space Dictation completed and its exact Final Transcript was
available to paste in another application. This specifically validates the
native Wayland adapter that replaced Electron's focus-bound clipboard write.

## Scope

This slice copies each successful Final Transcript once to the operating
system's normal clipboard. It does not copy Partial Transcripts, No Speech, or
failed Dictations. It does not maintain history or write Linux primary
selection. When explicitly enabled, Automatic Paste follows a successful copy
and targets the currently focused application; a paste failure preserves the
normal Clipboard Delivery fallback.

## Seam and lifecycle

`src/main/clipboard-delivery.ts` owns the single `accept(update, options)`
interface. It accepts the existing authoritative `DictationUpdate` contract,
delegates an eligible transcript to an injected clipboard writer, then invokes
the injected paste command only when `autoPaste` is enabled. Tests inject both
dependencies.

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
updates, and does not prevent the next Dictation from copying. A paste failure
resolves as `copied` because the clipboard remains the authoritative fallback.

## Automatic Paste adapter

`src/main/wayland-portal-paste.ts` owns one GJS helper process and serializes a
small content-free JSON command protocol. The helper obtains keyboard access
through `org.freedesktop.portal.RemoteDesktop`; transcript text never crosses
that protocol. After Clipboard Delivery, it emits physical Linux keycodes for
`Left Shift+Insert`, accepted by the current Chromium/GTK target probe. Physical
keycodes avoid Mutter's fallible keysym-to-keycode translation. Both keys are
released in nested cleanup even if an intermediate portal call fails. Target
bindings still apply: the installed Ghostty configuration maps `Shift+Insert`
to primary-selection paste and `Ctrl+Shift+V` to clipboard paste, so Ghostty
clipboard compatibility remains a separate acceptance decision.

The shortcut daemon distinguishes chord `released` from `cleared`. Dictation
stops on release, while portal paste waits for clear—every participating Ctrl,
Shift, and Space key is up—so the synthetic chord cannot inherit a physical
modifier still held after Space. Daemon loss reconciles to clear rather than
leaving paste blocked.

Automatic Paste is opt-in and the renderer persists only the enabled
preference. Humm requests portal permission while enabling it, disables the
feature when readiness fails, and disposes the session when the window closes
or the app quits.

## Privacy boundary

Humm does not retain transcript history. The normal system clipboard is an
explicit external delivery boundary: its contents can be read by other desktop
applications and can remain after Humm closes until overwritten by the desktop
or another application. Transcript text and clipboard errors are not logged.

Electron API reference:
https://www.electronjs.org/docs/latest/api/clipboard

## Verification boundary

Automated tests prove final-only eligibility, exact-text delivery, platform
adapter selection, one attempt per Dictation, failure isolation, paste-after-
copy ordering, helper lifecycle, physical paste-chord ordering, and recovery on
the next Dictation. A deterministic GNOME Wayland probe also proved that
unfocused Electron ownership fails while `wl-copy` succeeds. Live acceptance
confirmed Clipboard Delivery from an unfocused Dictation. Final Automatic
Paste acceptance remains manual because a fresh portal session requires a
human security-consent action.
