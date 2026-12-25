/**
 * The keys as they are printed on the keyboard in front of the person: ⌘ ⌥ ⇧ ↵ on a Mac, Ctrl Alt Shift Enter on every other one.
 * Every screen takes them from here and writes none by hand (`keys.test.ts`). Both kinds do the same: the app listens to ⌘ and to Ctrl.
 */
type Names = Readonly<Record<'mod' | 'alt' | 'shift' | 'enter', string>>;
const MAC: Names = { mod: '⌘', alt: '⌥', shift: '⇧', enter: '↵' },
  OTHER: Names = { mod: 'Ctrl', alt: 'Alt', shift: 'Shift', enter: 'Enter' };

/** Whether this is a Mac, an iPhone or an iPad. Where nothing can be read, no. */
export function isApple(nav: unknown = globalThis.navigator): boolean {
  const { platform, userAgentData } = (nav ?? {}) as { platform?: string; userAgentData?: { platform?: string } };
  return /^(mac|ip(hone|ad|od))/i.test(userAgentData?.platform || platform || '');
}
/** A saved shortcut writes ⌘ and Ctrl like this on every keyboard, so that a key somebody chose before goes on working. */
export const HELD = '⌘+';

export function keyboard(apple: boolean) {
  const names = apple ? MAC : OTHER;
  /** `mod K` is "⌘ K" or "Ctrl K". A plus says that a Mac writes the two together: `mod+K` is "⌘K" or "Ctrl K". */
  const keys = (words: string): string =>
    words.replace(/\b(mod|alt|shift|enter)\b/g, (one) => names[one as keyof Names]).replace(/\+/g, apple ? '' : ' ');
  return {
    keys,
    ENTER: names.enter,
    /** One key on a key cap: `mod`, `alt`, `shift`, `enter` or a letter. */
    cap: (one: string): string => names[one as keyof Names] ?? one.toUpperCase(),
    /** What has to be held, in a sentence. */
    MOD_WORDS: apple ? '⌘ or Ctrl' : 'Ctrl',
    /** A saved shortcut, as it is chosen: "⌘+/", "Ctrl+/". */
    saved: (chord: string): string => chord.replace(HELD, names.mod + '+'),
    /** A saved shortcut in the list of keys: "⇧ B", "Shift B". */
    listed: (chord: string): string => chord.replace(/Shift ?\+ ?/, names.shift + ' ').replace(HELD, names.mod + ' '),
  };
}
export const { keys, ENTER, cap, MOD_WORDS, saved, listed } = keyboard(isApple());

/** Some keyboards finish the composition before delivering the key that chose the character. */
export const composing = (e: KeyboardEvent): boolean => e.isComposing || e.keyCode === 229;
