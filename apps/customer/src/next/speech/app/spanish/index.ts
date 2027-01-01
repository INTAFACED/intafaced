/** The whole app in Spanish. Only whoever chose it loads this file, before the first page is drawn. */
import { Fragment, speakThrough } from '../jsx.ts';
import { propsSaid, saidBy, type Said } from '../says.ts';
import { ALL } from './all.ts';

const said: Said = saidBy(ALL);

/** Words that are painted on a canvas or written into the page without React go through a few calls of the browser's own (`base/veil.ts` covers them there too). */
let plain: (() => void) | null = null;
function byHand(): () => void {
  const undo: (() => void)[] = [],
    put = (of: object, name: string, by: PropertyDescriptor): void => {
      const was = Object.getOwnPropertyDescriptor(of, name)!;
      Object.defineProperty(of, name, { ...was, ...by });
      undo.push(() => Object.defineProperty(of, name, was));
    },
    written = (of: object, name: string): void => {
      const { set } = Object.getOwnPropertyDescriptor(of, name) ?? {};
      if (!set) return;
      put(of, name, {
        set(this: unknown, text: unknown) {
          set.call(this, typeof text === 'string' ? said.late(text) : text);
        },
      });
    };
  written(Node.prototype, 'textContent');
  written(Document.prototype, 'title');
  if (typeof CanvasRenderingContext2D !== 'undefined') {
    const pen = CanvasRenderingContext2D.prototype;
    for (const call of ['fillText', 'strokeText', 'measureText'] as const) {
      const was = pen[call] as (this: CanvasRenderingContext2D, text: string, ...at: number[]) => unknown;
      put(pen, call, {
        value(this: CanvasRenderingContext2D, text: string, ...at: number[]) {
          return was.call(this, said.late(String(text)), ...at);
        },
      });
    }
  }
  return () => undo.reverse().forEach((back) => back());
}

export function speakSpanish(): void {
  speakThrough((type, props) => propsSaid(type, props, said, Fragment));
  plain ??= byHand();
  document.documentElement.lang = 'es';
  // A walk reads here what is still English (`tooling/walk`).
  Object.assign(globalThis, { stillEnglish: said.missed });
}
export function speakEnglish(): void {
  speakThrough(null);
  plain?.();
  plain = null;
  document.documentElement.lang = 'en';
}
/** For Search: what somebody typed in Spanish is looked for in what stands there in Spanish. */
export const inSpanish = said;
