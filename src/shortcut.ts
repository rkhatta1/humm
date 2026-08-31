export const DEFAULT_SHORTCUT = 'CTRL+SHIFT+SPACE';

const MODIFIER_ORDER = ['CTRL', 'ALT', 'SHIFT', 'SUPER'] as const;
type ShortcutModifier = (typeof MODIFIER_ORDER)[number];

const TRIGGERS = {
  ESCAPE: { code: 'Escape', evdevCode: 1, label: 'Escape' },
  '1': { code: 'Digit1', evdevCode: 2, label: '1' },
  '2': { code: 'Digit2', evdevCode: 3, label: '2' },
  '3': { code: 'Digit3', evdevCode: 4, label: '3' },
  '4': { code: 'Digit4', evdevCode: 5, label: '4' },
  '5': { code: 'Digit5', evdevCode: 6, label: '5' },
  '6': { code: 'Digit6', evdevCode: 7, label: '6' },
  '7': { code: 'Digit7', evdevCode: 8, label: '7' },
  '8': { code: 'Digit8', evdevCode: 9, label: '8' },
  '9': { code: 'Digit9', evdevCode: 10, label: '9' },
  '0': { code: 'Digit0', evdevCode: 11, label: '0' },
  BACKSPACE: { code: 'Backspace', evdevCode: 14, label: 'Backspace' },
  TAB: { code: 'Tab', evdevCode: 15, label: 'Tab' },
  Q: { code: 'KeyQ', evdevCode: 16, label: 'Q' },
  W: { code: 'KeyW', evdevCode: 17, label: 'W' },
  E: { code: 'KeyE', evdevCode: 18, label: 'E' },
  R: { code: 'KeyR', evdevCode: 19, label: 'R' },
  T: { code: 'KeyT', evdevCode: 20, label: 'T' },
  Y: { code: 'KeyY', evdevCode: 21, label: 'Y' },
  U: { code: 'KeyU', evdevCode: 22, label: 'U' },
  I: { code: 'KeyI', evdevCode: 23, label: 'I' },
  O: { code: 'KeyO', evdevCode: 24, label: 'O' },
  P: { code: 'KeyP', evdevCode: 25, label: 'P' },
  ENTER: { code: 'Enter', evdevCode: 28, label: 'Enter' },
  A: { code: 'KeyA', evdevCode: 30, label: 'A' },
  S: { code: 'KeyS', evdevCode: 31, label: 'S' },
  D: { code: 'KeyD', evdevCode: 32, label: 'D' },
  F: { code: 'KeyF', evdevCode: 33, label: 'F' },
  G: { code: 'KeyG', evdevCode: 34, label: 'G' },
  H: { code: 'KeyH', evdevCode: 35, label: 'H' },
  J: { code: 'KeyJ', evdevCode: 36, label: 'J' },
  K: { code: 'KeyK', evdevCode: 37, label: 'K' },
  L: { code: 'KeyL', evdevCode: 38, label: 'L' },
  Z: { code: 'KeyZ', evdevCode: 44, label: 'Z' },
  X: { code: 'KeyX', evdevCode: 45, label: 'X' },
  C: { code: 'KeyC', evdevCode: 46, label: 'C' },
  V: { code: 'KeyV', evdevCode: 47, label: 'V' },
  B: { code: 'KeyB', evdevCode: 48, label: 'B' },
  N: { code: 'KeyN', evdevCode: 49, label: 'N' },
  M: { code: 'KeyM', evdevCode: 50, label: 'M' },
  SPACE: { code: 'Space', evdevCode: 57, label: 'Space' },
  UP: { code: 'ArrowUp', evdevCode: 103, label: 'Up' },
  LEFT: { code: 'ArrowLeft', evdevCode: 105, label: 'Left' },
  RIGHT: { code: 'ArrowRight', evdevCode: 106, label: 'Right' },
  DOWN: { code: 'ArrowDown', evdevCode: 108, label: 'Down' },
} as const;

type TriggerName = keyof typeof TRIGGERS;

export type ShortcutDefinition = {
  canonical: string;
  display: string;
  evdevCode: number;
  modifierMask: number;
};

type KeyboardShortcutInput = {
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
};

const MODIFIER_MASK: Record<ShortcutModifier, number> = {
  CTRL: 1,
  ALT: 2,
  SHIFT: 4,
  SUPER: 8,
};

const MODIFIER_LABEL: Record<ShortcutModifier, string> = {
  CTRL: 'Ctrl',
  ALT: 'Alt',
  SHIFT: 'Shift',
  SUPER: 'Super',
};

const triggerEntries = Object.entries(TRIGGERS) as Array<
  [TriggerName, (typeof TRIGGERS)[TriggerName]]
>;

export const parseShortcut = (
  value: string,
): ShortcutDefinition | undefined => {
  const parts = value.trim().toUpperCase().split('+');
  if (parts.length < 2 || new Set(parts).size !== parts.length) return undefined;

  const triggerName = parts.at(-1) as TriggerName;
  const trigger = TRIGGERS[triggerName];
  if (!trigger) return undefined;

  const rawModifiers = parts.slice(0, -1);
  if (
    rawModifiers.length === 0 ||
    rawModifiers.some(
      (modifier) => !MODIFIER_ORDER.includes(modifier as ShortcutModifier),
    )
  ) {
    return undefined;
  }

  const modifiers = MODIFIER_ORDER.filter((modifier) =>
    rawModifiers.includes(modifier),
  );
  if (modifiers.length !== rawModifiers.length) return undefined;

  return {
    canonical: [...modifiers, triggerName].join('+'),
    display: [
      ...modifiers.map((modifier) => MODIFIER_LABEL[modifier]),
      trigger.label,
    ].join(' + '),
    evdevCode: trigger.evdevCode,
    modifierMask: modifiers.reduce(
      (mask, modifier) => mask | MODIFIER_MASK[modifier],
      0,
    ),
  };
};

export const shortcutFromKeyboardInput = (
  input: KeyboardShortcutInput,
): ShortcutDefinition | undefined => {
  const triggerEntry = triggerEntries.find(
    ([, trigger]) => trigger.code === input.code,
  );
  if (!triggerEntry) return undefined;

  const modifiers: ShortcutModifier[] = [];
  if (input.ctrlKey) modifiers.push('CTRL');
  if (input.altKey) modifiers.push('ALT');
  if (input.shiftKey) modifiers.push('SHIFT');
  if (input.metaKey) modifiers.push('SUPER');
  if (modifiers.length === 0) return undefined;

  return parseShortcut([...modifiers, triggerEntry[0]].join('+'));
};
