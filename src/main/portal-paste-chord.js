const KEY_RELEASED = 0;
const KEY_PRESSED = 1;
const SHIFT_LEFT_KEYCODE = 42;
const INSERT_KEYCODE = 110;

/** @param {(keycode: number, state: number) => Promise<void>} notifyKey */
export const sendPasteChord = async (notifyKey) => {
  let modifierPressed = false;
  let keyPressed = false;
  try {
    await notifyKey(SHIFT_LEFT_KEYCODE, KEY_PRESSED);
    modifierPressed = true;
    await notifyKey(INSERT_KEYCODE, KEY_PRESSED);
    keyPressed = true;
  } finally {
    try {
      if (keyPressed) await notifyKey(INSERT_KEYCODE, KEY_RELEASED);
    } finally {
      if (modifierPressed) {
        await notifyKey(SHIFT_LEFT_KEYCODE, KEY_RELEASED);
      }
    }
  }
};
