/** What a sale of something owned may end in: the coin that lies in trading, or the long that is open. A short is refused here, whoever read the line and however. */
import type { Draft, MarketId, Said } from '../../plug';
import { saleOf } from '../../base/command/own-sale';
import { whichOf } from '../../base/command/which';
import { posOf, type Look, type Mine } from './seen';

interface Owned {
  /** The coin, or "position", as it was typed. */ readonly word: string;
  readonly is: 'trade' | 'coin' | 'either';
  /** The coin that was named. */ readonly bases?: ReadonlySet<string>;
  /** The market on screen: "my position" is the one there. */ readonly here?: MarketId | null;
}
export function onlyOwned(s: Mine, look: Look, line: string, what: Owned, said: Said, read: (line: string) => Said): Said {
  const isCoin = (id: string): boolean => look.market(id)?.kind === 'spot',
    /** It opens a trade in the price, or buys a short back. */ against = (d: Draft): boolean =>
      d.do === 'open' || d.do === 'ladder'
        ? !isCoin(d.market) || d.side === 'long'
        : d.do === 'flip' || (d.do === 'close' && posOf(s, d.market)?.dir === -1),
    kept = (one: Said): Said => ({
      ...one,
      next: one.next.filter((n) => {
        const { draft } = read(n);
        return draft !== null && !against(draft);
      }),
    });
  // "All my coins" is asked for one by one, also where there is only one.
  if (said.draft && !against(said.draft) && (what.bases || what.is === 'trade')) return kept(said);
  // It asks already, and nothing it offers is a short: "sell half link stop 7", now or at 7?
  if (!said.draft && said.next.length && kept(said).next.length === said.next.length) return said;

  const baseOf = (id: MarketId): string => look.market(id)?.base ?? id,
    of = (id: MarketId): boolean => !what.bases || what.bases.has(baseOf(id)),
    base = what.bases ? [...what.bases][0]! : null,
    held = [
      ...(what.is === 'trade' ? [] : s.coins.filter((c) => of(c.market)).map((c) => ({ market: c.market, how: 'sell' as const }))),
      ...(what.is === 'coin'
        ? []
        : s.pos.filter((p) => p.dir === 1 && of(p.market)).map((p) => ({ market: p.market, how: 'close' as const }))),
    ],
    front = what.is === 'trade' ? held.filter((h) => h.market === what.here) : [],
    ways = (front.length ? front : held).map(({ market, how }) => {
      const text = saleOf(line, what.word, market, how),
        one = kept(read(text));
      // The coin is told as it was typed. "Long" is no coin, and would be taken for a slip in its name.
      return {
        text,
        said: { ...one, parts: what.bases ? one.parts.map((p) => (p.text === market ? { ...p, text: what.word } : p)) : one.parts },
      };
    }),
    good = ways.filter((w) => w.said.draft && !against(w.said.draft)),
    no = (words: string, next: readonly string[] = []): Said => ({
      draft: null,
      parts: said.parts,
      problems: [{ field: 'market', words, weight: 'stops', ...(next.length ? { reading: true } : {}) }],
      next: [...next],
    });
  if (good.length === 1 && (what.bases || what.is === 'trade')) return good[0]!.said;
  if (good.length) {
    const which = whichOf(
      base ? `The ${base} you own, or your open long?` : 'Which one?',
      good.map((w) => w.text),
    );
    return no(which.words, which.next);
  }
  // It is theirs, and something in the line can't be done with it: said as the reader says it of that one.
  if (ways.length) {
    const [first] = ways;
    return first!.said.draft ? no('This sale can’t be read. Say how much of it.') : first!.said;
  }
  if (s.old) return no('Checking what you have open.');
  if (s.unread) return no('Your positions can’t be read right now. Try again in a moment.');
  if (s.coinsUnread) return no('What you have in trading can’t be read right now. Try again in a moment.');
  if (!base)
    return no(
      what.is === 'coin'
        ? 'You have no coins in trading to sell.'
        : what.is === 'trade'
          ? 'You have no long to sell.'
          : 'You have nothing in trading to sell.',
    );
  return no(`You have no ${base} in trading to sell.${s.pos.some((p) => of(p.market)) ? ' Your trade there is a short.' : ''}`);
}
