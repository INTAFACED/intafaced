/** A public address, and the guard in front of every field that takes one: a key or recovery words never stay in it. */
export const isPublicAddress = (text: string): boolean => /^0x[a-f0-9]{40}$/i.test(text);
/** What somebody has typed so far can still become one. */
export const mayBecomeAddress = (text: string): boolean => text === '' || /^(?:0|0x[0-9a-f]{0,40})$/i.test(text);
/** They pressed before it was whole. It stays in the field, and they hear what is missing. Null: it is no beginning of one. */
export const notWhole = (text: string): string | null =>
  /^0x[0-9a-f]{0,39}$/i.test(text) ? `An address has 42 characters. This one has ${text.length}.` : null;
export const ONLY_PUBLIC = 'Use only the public address, starting with 0x. Never paste a key or recovery words.';
