const KEY_RELEASED = 0;
const KEY_PRESSED = 1;
const CTRL_LEFT_KEYCODE = 29;
const SHIFT_LEFT_KEYCODE = 42;
const V_KEYCODE = 47;
const INSERT_KEYCODE = 110;
const MODIFIER_SETTLE_MS = 30;
const PRIMARY_KEY_HOLD_MS = 50;
const MODIFIER_RELEASE_MS = 30;

const wait = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

/**
 * @param {(keycode: number, state: number) => Promise<void>} notifyKey
 * @param {string | undefined} activeApplication
 */
export const sendPasteChord = async (notifyKey, activeApplication) => {
  const chord =
    activeApplication === 'Codex'
      ? [SHIFT_LEFT_KEYCODE, INSERT_KEYCODE]
      : [CTRL_LEFT_KEYCODE, SHIFT_LEFT_KEYCODE, V_KEYCODE];
  const pressedKeys = [];
  let operationError;

  try {
    for (const [index, keycode] of chord.entries()) {
      await notifyKey(keycode, KEY_PRESSED);
      pressedKeys.push(keycode);
      await wait(
        index === chord.length - 1
          ? PRIMARY_KEY_HOLD_MS
          : MODIFIER_SETTLE_MS,
      );
    }
  } catch (error) {
    operationError = error;
  }

  let releaseError;
  for (let index = pressedKeys.length - 1; index >= 0; index -= 1) {
    try {
      await notifyKey(pressedKeys[index], KEY_RELEASED);
    } catch (error) {
      releaseError ??= error;
    }
    if (index > 0) {
      await wait(MODIFIER_RELEASE_MS);
    }
  }

  if (operationError) throw operationError;
  if (releaseError) throw releaseError;
};
