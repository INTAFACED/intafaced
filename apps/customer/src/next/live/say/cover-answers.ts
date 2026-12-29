/**
 * The answers under a question are whole orders, one press away. "Sell half my Ether at 1,700": coins or trade? Whichever it is, it is sold at 1,700. An
 * answer that leaves out a figure of the sentence gets it back, and where it has no place in it, the answer isn't offered.
 */
import { patterned } from './patterns';
import type { Market } from '../../plug';
import type { Heard } from '../../plug/heard';
import type { Draft } from '../../plug';
import { waitsFor } from './cover-grounds';
import { unplaced } from './cover-proof';
import { text, type Look, type Mine } from './seen';
import { take } from './talk-words';

type Strict = (line: string) => { readonly draft: Draft | null };
/** Questions that ask which one is meant. In others an answer is a first step and says so. */
const WHICH = /coins or the|^Which (?:one|ones|market|trade|coins)|, or \$\d/;

export function whole(s: Mine, look: Look, all: readonly Market[], sentence: string, heard: Heard, strict: Strict): Heard {
  const others = heard.wants.filter((w) => w.is !== 'ask'),
    left = (line: string) => {
      const said = strict(line);
      if (!said.draft) return undefined;
      return unplaced(
        s,
        look,
        all,
        sentence,
        { ...heard, wants: [...others, { is: 'order', line, said } as Heard['wants'][number]] },
        strict,
      );
    },
    fitted = (line: string): string[] => {
      const lost = left(line);
      // "Reduce Solana by half, stop to entry": an answer without the stop is half of it.
      if (!lost)
        return waitsFor(sentence, line) && (/ stop /.test(kept) || !/(?<!\p{L})(?:stopp?|sl)(?!\p{L})/iu.test(sentence)) ? [line] : [];
      if (lost.is !== 'N' && lost.is !== 'D') return [];
      const id = /^close (?:(?:exactly |\$)?[\d.]+%? )?(\S+-(?:PERP|USDC))$/.exec(line)?.[1],
        mark = id ? look.mark(id) : null,
        short = s.pos.some((p) => p.market === id && p.dir === -1),
        // On the winning side it waits there. On the losing side only a whole trade can go, by its stop, and coins can't.
        wins = mark !== null && lost.v > mark !== short,
        put =
          !id || wins ? `${line} at ${text(lost.v)}` : line === `close ${id}` && id.endsWith('-PERP') ? `${id} stop ${text(lost.v)}` : null;
      return put && left(put) === null ? [put] : [];
    };
  if (!heard.wants.some((w) => w.is === 'ask' && WHICH.test(w.words) && w.next.length)) return heard;
  // "Move 300 from Solana to Hype": an answer that only sells the Solana is half of it.
  const kept = JSON.stringify(heard.wants.map((w) => (w.is === 'ask' ? w.next : w.line))),
    baseOf = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, ''),
    forgot = take(sentence, all).coins.some(
      (c) => c.ms.length > 0 && !c.ms.some((m) => patterned(`(?<![A-Z\\d])${baseOf(m.id)}(?![A-Z\\d])`, 'i').test(kept)),
    );
  if (forgot) return { ...heard, wants: heard.wants.map((w) => (w.is === 'ask' && WHICH.test(w.words) ? { ...w, next: [] } : w)) };
  return { ...heard, wants: heard.wants.map((w) => (w.is === 'ask' && WHICH.test(w.words) ? { ...w, next: w.next.flatMap(fitted) } : w)) };
}
