/**
 * The modifier keys as the person's own keyboard names them: Option and ⌘ on a Mac, Alt and Ctrl elsewhere, one word
 * each, as the redesign's S08 draws them.
 */
export interface ModifierNames {
  /** The layout keys' modifier. */
  alt: string;
  /** The browser's command modifier, held for search, the shortcuts list and undo. */
  mod: string;
}

/** The names for a platform string (`navigator.platform`): a Mac, iPhone or iPad names Option and ⌘. */
export function modifierNamesFor(platform: string): ModifierNames {
  return /mac|iphone|ipad/i.test(platform) ? { alt: 'Option', mod: '⌘' } : { alt: 'Alt', mod: 'Ctrl' };
}

/** The names on this device. */
export const MODIFIERS: ModifierNames = modifierNamesFor(typeof navigator === 'undefined' ? '' : navigator.platform);
