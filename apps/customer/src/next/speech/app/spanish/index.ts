/** The whole app in Spanish. Only whoever chose it loads this file, before the first page is drawn. */
import { onTyped } from '../../../../shared/typed-names.ts';
import { readInk } from '../../../base/ink.ts';
import { Fragment, speakThrough } from '../jsx.ts';
import { OWN, propsSaid } from '../says.ts';
import { said } from './said.ts';

/** Beside a candle these are four prices, and on a button something to press. */
const CANDLE: Readonly<Record<string, string>> = { Open: 'Apertura', High: 'Máximo', Low: 'Mínimo', Close: 'Cierre' };

/** Words that are written into the page without React go through two setters. They are laid once, and in English they hand on what they get. */
let speaking = false,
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
        const ours = speaking && typeof text === 'string' && !(this instanceof Element && OWN.has(this.localName));
        set.call(this, ours ? said.late(text) : text);
      },
    });
  }
}

onTyped(said.keep);

export function speakSpanish(): void {
  speakThrough((type, props) => propsSaid(type, props, said, Fragment));
  speaking = true;
  byHand();
  readInk('says', (_, words) => CANDLE[words] ?? said.late(words));
  document.documentElement.lang = 'es';
  // A walk reads here what is still English (`tooling/walk`).
  Object.assign(globalThis, { stillEnglish: said.missed });
}
export function speakEnglish(): void {
  speakThrough(null);
  speaking = false;
  readInk('says', null);
  document.documentElement.lang = 'en';
}
/** For Search: what somebody typed in Spanish is looked for in what stands there in Spanish. */
export const inSpanish = said;
