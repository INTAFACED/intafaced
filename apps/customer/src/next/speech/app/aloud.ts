/** One language for the whole app, whichever it is: every element, the words that are written into the page without React, and the letters a chart draws. */
import { onTyped } from '../../../shared/typed-names.ts';
import { hearIn, type Tongue } from '../../base/command/heard.ts';
import { readInk } from '../../base/ink.ts';
import type { Lang } from '../speech.ts';
import { Fragment, speakThrough } from './jsx.ts';
import { OWN, propsSaid, type Said } from './says.ts';

/** Words that are written into the page without React go through two setters. They are laid once, and in English they hand on what they get. */
let speaking: Said | null = null,
  laid = false;
function byHand(): void {
  if (laid) return;
  laid = true;
  for (const [of, name] of [
    [Node.prototype, 'textContent'],
    [Document.prototype, 'title'],
  ] as const) {
    const was = Object.getOwnPropertyDescriptor(of, name);
    if (!was?.set) continue;
    const { set } = was;
    Object.defineProperty(of, name, {
      ...was,
      set(this: unknown, text: unknown) {
        // The stylesheet of a kept picture holds its letters too: looked for among the sentences, it held the whole page up for minutes (#22775).
        // React writes a lone text here too, so a name that stays as it was typed is left alone here as well.
        const ours =
          speaking &&
          typeof text === 'string' &&
          !(this instanceof Element && (OWN.has(this.localName) || this.closest('[translate="no"]')));
        set.call(this, ours ? speaking!.late(text) : text);
      },
    });
  }
}
/** `drawn`: a word that means something else beside a candle than on a button. `hears`: what Search understands of this language. */
export function aloud(
  lang: Exclude<Lang, 'en'>,
  said: Said,
  drawn: Readonly<Record<string, string>> = {},
  hears: Tongue | null = null,
): () => void {
  onTyped(said.keep);
  return () => {
    speakThrough((type, props) => propsSaid(type, props, said, Fragment));
    speaking = said;
    hearIn(hears);
    byHand();
    readInk('says', (_, words) => drawn[words] ?? said.late(words));
    document.documentElement.lang = lang;
    // A walk reads here what is still English (`tooling/walk`).
    Object.assign(globalThis, { stillEnglish: said.missed });
  };
}
export function speakEnglish(): void {
  speakThrough(null);
  speaking = null;
  hearIn(null);
  readInk('says', null);
  document.documentElement.lang = 'en';
}
