/**
 * What the whole app takes from the answers to questions: whether a line sounds like one, and the words on two buttons. It comes with every first visit,
 * so what only answers questions (`questions.ts`, `question-words.ts`) stays out of here and comes with the search.
 */
import type { Dec } from '../../plug.ts';
import { abs, cmp, mul, round } from '../dec.ts';

export const START =
  /^(?:what(?:s| is)?|when|why|where|who|which|how|can i|could i|should i|may i|am i|are|is|do i|did i|have i|will|would|has|does|was|wie\w*|wo\w*|wer|wann|warum|welch\w*|kann|kannst|konnte|soll|darf|bin|ist|sind|habe?|geht|gibt|muss|reicht|droht)\b/;

/** A question whose subject isn't in this vocabulary must never become an instruction to trade. */
export function soundsLikeQuestion(text: string): boolean {
  if (/^wie gestern\b/i.test(text.trim()) && !text.includes('?')) return false;
  return (
    text.includes('?') ||
    START.test(
      text
        .toLowerCase()
        .trim()
        .replace(/^(?:(?:hey|um+|uh+|also|ähm?|okay|ok|sorry|well)[, ]+)+/, ''),
    )
  );
}

/** Whole dollars from $100 up, rounded up so a loss never sounds smaller than it is. */
function lossLabel(x: Dec, de: boolean): string {
  const magnitude = abs(x);
  const places = cmp(magnitude, '100') >= 0 ? 0 : 2;
  const rounded = round(magnitude, places, 'ceil');
  const [full = '0', cents = ''] = rounded.split('.');
  const groupedNum = full.replace(/\B(?=(\d{3})+(?!\d))/g, de ? '.' : ',');
  const formatted = places === 0 ? groupedNum : `${groupedNum}${de ? ',' : '.'}${cents.padEnd(2, '0')}`;
  return de ? `${formatted} USD` : `$${formatted}`;
}

export function tightenButton(name: string, loss: Dec, covered: number, steps = 1, de = false): string {
  const shown = lossLabel(loss, de);
  if (steps > 1) {
    if (de) return `${name}-Stopp näher setzen (1 von ${steps}; ${shown} gesamt nach allen ${steps})`;
    return `Move ${name} stop (1 of ${steps}; ${shown} total after ${steps === 2 ? 'both' : `all ${steps}`})`;
  }
  if (de) return `${name}-Stopp näher setzen (neuer Verlust ${shown}${covered > 1 ? ' gesamt' : ''})`;
  return `Move ${name} stop (new loss ${shown}${covered > 1 ? ' total' : ''})`;
}

export function shrinkButton(name: string, share: Dec, de = false): string {
  if (cmp(share, '1') >= 0) return de ? `${name} schließen` : `Close ${name}`;
  const pct = round(mul(share, '100', 'ceil'), 0, 'ceil');
  return de ? `${name} um ${pct} % kürzen` : `Cut ${name} by ${pct}%`;
}
