import { describe, expect, it } from 'vitest';
import { modifierNamesFor } from './modifier-keys';

// S08 names each modifier in one word, as the person's own keyboard does.
describe('modifierNamesFor', () => {
  it('names Option and ⌘ on a Mac, an iPhone or an iPad', () => {
    for (const platform of ['MacIntel', 'iPhone', 'iPad']) expect(modifierNamesFor(platform)).toEqual({ alt: 'Option', mod: '⌘' });
  });
  it('names Alt and Ctrl elsewhere, and when the platform is unknown', () => {
    for (const platform of ['Win32', 'Linux x86_64', '']) expect(modifierNamesFor(platform)).toEqual({ alt: 'Alt', mod: 'Ctrl' });
  });
});
