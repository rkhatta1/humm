# 02 — Drive one simulated Dictation end-to-end

**What to build:** Let a user perform one complete in-window Dictation against a deterministic fake provider transport. The same path the real provider will use must show lifecycle state, a mutable Partial Transcript, an authoritative Final Transcript, and relative timing diagnostics.

**Blocked by:** 01 — Make Humm configuration-safe.

**Status:** CLOSED

- [x] Holding the control with a pointer starts one Dictation; releasing it finalizes that same Dictation.
- [x] Space and Enter provide the same press-and-hold behavior without introducing toggle mode.
- [x] The visible lifecycle follows `idle`, `starting`, `streaming`, `finalizing`, then `completed` or `failed`; overlapping Dictations are impossible.
- [x] A simulated Partial Transcript appears while active and is replaced by one authoritative simulated Final Transcript.
- [x] Starting a new Dictation clears the prior transcript, error, and Latency Timeline.
- [x] Cross-boundary commands and events carry a unique Dictation identity; stale or post-terminal events cannot alter the current UI.
- [x] The Latency Timeline uses one monotonic origin and exposes press, first partial, release, and final markers without logging transcript content.
- [x] Public `DictationSession` tests cover the successful partial-to-final lifecycle, ordering, stale-event rejection, and terminal cleanup through a fake transport.
- [x] Typecheck and lint pass, and the simulated flow is manually demoable in the Electron window.

## Verification

- `pnpm test`: 7 passing tests.
- `pnpm typecheck` and `pnpm lint`: pass.
- Node 24 Forge package: pass; packaged ASAR contains only `.vite` artifacts and `package.json`.
- Electron CDP check: pointer, Enter, and Space each showed Partial Transcript, finalization, authoritative Final Transcript, and monotonic timing; a new press cleared the prior view.
