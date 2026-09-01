# Clipboard Delivery

Status: Clipboard Delivery and Automatic Paste accepted

## Live acceptance

Accepted on Ubuntu GNOME 46 Wayland on 2026-08-31. With Humm unfocused, a
Ctrl+Shift+Space Dictation completed and its exact Final Transcript was
available to paste in another application. This specifically validates the
native Wayland adapter that replaced Electron's focus-bound clipboard write.
Automatic Paste was also accepted live in Codex, Ghostty, and other tested
desktop inputs after target-aware chord routing was added.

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

## Automatic Paste adapters

`src/main/wayland-portal-paste.ts` owns one GJS helper process and serializes a
small content-free JSON command protocol. The helper obtains keyboard access
through `org.freedesktop.portal.RemoteDesktop`; transcript text never crosses
that protocol. After Clipboard Delivery, the helper identifies the active
application through AT-SPI and emits paced physical Linux keycodes. Codex
receives `Left Shift+Insert`; all other applications and lookup failures receive
`Left Ctrl+Left Shift+V`. This matches Ghostty's normal-clipboard binding rather
than its `Shift+Insert` primary-selection binding. Application names are used
only for the immediate decision and are neither retained nor logged. Physical
keycodes avoid Mutter's fallible keysym-to-keycode translation. Successfully
pressed keys are released in reverse order even if an intermediate portal call
fails.

The shortcut daemon distinguishes chord `released` from `cleared`. Dictation
stops on release, while portal paste waits for clear—every participating Ctrl,
Shift, and Space key is up—so the synthetic chord cannot inherit a physical
modifier still held after Space. Daemon loss reconciles to clear rather than
leaving paste blocked.

`src/main/x11-paste.ts` validates `/usr/bin/xdotool` when Automatic Paste is
enabled in an X11 session. After Clipboard Delivery and shortcut clear, it uses
XTEST to send `Ctrl+Shift+V` to the focused application. ChatGPT and Codex use
`Ctrl+V` instead because their Linux desktop input duplicates
`Ctrl+Shift+V` pastes. The command contains no transcript text. Debian and RPM
packages declare `xdotool` as a runtime dependency; a missing or failed command
disables Automatic Paste without affecting Clipboard Delivery.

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
copy ordering, Wayland helper lifecycle, X11 command preparation, target-aware
Wayland paste-chord ordering, and recovery on the next Dictation. A
deterministic GNOME Wayland probe also proved that unfocused Electron ownership
fails while `wl-copy` succeeds. Live acceptance confirmed Clipboard Delivery
and Automatic Paste from unfocused Dictation in Codex, Ghostty, and other
tested Wayland inputs. X11 Automatic Paste still requires live acceptance.
