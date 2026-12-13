export interface ModifierNames {
  alt: string;
  mod: string;
}

function modifierNamesFor(platform: string): ModifierNames {
  return /mac|iphone|ipad/i.test(platform) ? { alt: 'Option', mod: '⌘' } : { alt: 'Alt', mod: 'Ctrl' };
}

export const MODIFIERS: ModifierNames = modifierNamesFor(typeof navigator === 'undefined' ? '' : navigator.platform);
