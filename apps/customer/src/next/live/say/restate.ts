/**
 * "Buy 500, no wait, 300 of eth": people correct themselves while they talk, and the last thing they said counts. A sentence is cut where it is
 * corrected; each piece says an amount, a coin, a side, a leverage, a stop or a target; and what a later piece says takes the place of what an earlier
 * one said. What nobody took back stays: a stop is never lost. A piece with a word in it that nobody knows here isn't read, and then nothing is guessed.
 */
import { patterned } from './patterns';

/** Where somebody corrects themselves. "No stop" and "no target" are no corrections. */
const TURN = patterned(
  '(?:^|(?<=[\\s,.;:!?-]))(?:' +
    [
      'no\\s+wait',
      'wait\\s+no',
      'hold\\s+on',
      'hang\\s+on',
      'scratch\\s+(?:that|it)(?!\\s+(?:stop|target|sl|tp|price|size|entry))',
      'strike\\s+that',
      '(?:change|switch|turn)\\s+(?:that|it)\\s+(?:in)?to',
      "(?:or\\s+)?(?:let(?:'?s)?\\s+)?(?:make|say)\\s+(?:it|that)",
      "let(?:'?s)?\\s+(?:say|do)",
      'or\\s+(?:rather|better|no)',
      '(?:i\\s+)?mean(?:t)?(?:\\s+to\\s+say)?',
      'wrong',
      'correction',
      'actually',
      'rather',
      'sorry',
      'whoops',
      'oops',
      'wait',
      'nope',
      'nah',
      'no(?!\\s+(?:stop|sl|target|tp|take|leverage|limit|more|less|loss|longer|idea|need|rush|worries|problem)\\b)',
      '(?:ich\\s+)?mein(?:e|te)(?=[\\s,]+(?:für\\s+|fuer\\s+)?(?:\\$?\\d|[a-z]+\\s*[,.]?\\s*(?:$|stop|für|fuer|long|short|,)))',
      'besser\\s+gesagt',
      'mach\\s+(?:daraus|lieber|draus)',
      '(?:doch\\s+)?lieber',
      'korrektur',
      'quatsch',
      'moment',
      'sondern',
      'warte',
      'nein',
      'nee',
      'nö',
      'ne',
      'ach',
      'doch',
    ].join('|') +
    ')(?=$|[\\s,.;:!?-])',
  'gi',
);
/** Does somebody correct themselves in here? */
export const corrects = (text: string): boolean => {
  TURN.lastIndex = 0;
  return TURN.test(text);
};
const EITHER = /(?<![\w.])(\$?\d+(?:\.\d+)?k?)\s+(?:or|oder)\s+(\$?\d+(?:\.\d+)?k?)(?![\w.]*[%x])(\s+(?:of|dollars?|bucks|usdc?)\b)?/i;
/** "Buy 500 or 300 of eth": two amounts, and nobody picks one of them for somebody. "Btc 47000 or 44100 risk $200" says two prices. */
export function eitherIn(text: string): { readonly all: string; readonly one: string; readonly two: string } | null {
  const hit = EITHER.exec(text);
  if (!hit || /\b(?:risk|stop|sl|target|tp|at|limit|between|alert|tell)\b/i.test(text) || !(hit[3] || /\b(?:buy|kaufe?)\b/i.test(text)))
    return null;
  return { all: hit[0].slice(0, hit[0].length - (hit[3]?.length ?? 0)), one: hit[1]!, two: hit[2]! };
}

interface Piece {
  verb?: string;
  amount?: { n: string; unit: '$' | ''; /** "300 eth" and "eth 300" and "300 of eth" aren't the same. */ of?: boolean; glued?: boolean };
  coin?: string;
  lever?: string;
  mode?: string;
  stop?: string;
  target?: string;
  price?: string;
}
const OPENS = /^(?:buy|long|short|sell|bid)$/,
  /** Said around the rest, and says nothing itself. */ FILL =
    /^(?:a|an|the|my|me|us|of|for|in|into|on|with|at|to|and|then|so|worth|please|pls|just|only|now|it|that|this|some|like|uh+|um+|er|hmm+|oh|ah|you|know|what|order|trade|position|size|amount|instead|bitte|mal|jetzt|und|mit|auf|von|bei|für|fuer|im|ein|eine|einen|den|dem|das|der|die|mir|statt|dessen|stattdessen|dann|nur|go|leverage|lev|hebel|usd|usdc|dollars?|bucks|i|want|wanna|would|can|could|let's|lets|okay|ok|yeah|hey|make|set|put|move|change)$/;
const GERMAN: Readonly<Record<string, string>> = {
  kauf: 'buy',
  kaufe: 'buy',
  kaufen: 'buy',
  verkauf: 'sell',
  verkaufe: 'sell',
  verkaufen: 'sell',
};

/** What one piece says. Null: something in it isn't known here, or it says the same thing twice. */
function pieceOf(text: string, coinOf: (w: string) => boolean): Piece | null {
  const all = text
      .replace(/[,;:!?]+(?=\s|$)/g, ' ')
      .replace(/\.+(?=\s|$)/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean),
    out: Piece = {};
  let where: 'stop' | 'target' | 'price' | null = null,
    no = false;
  const put = <K extends keyof Piece>(k: K, v: Piece[K]): boolean => {
    if (out[k] !== undefined && JSON.stringify(out[k]) !== JSON.stringify(v)) return false;
    out[k] = v;
    return true;
  };
  for (let i = 0; i < all.length; i++) {
    const raw = all[i]!,
      w = raw.toLowerCase(),
      verb = GERMAN[w] ?? w;
    if (OPENS.test(verb)) {
      // "Buy … long" is a long.
      if (out.verb === 'buy' && verb === 'long') out.verb = 'long';
      else if (!(out.verb === 'long' && verb === 'buy') && !put('verb', verb)) return null;
      continue;
    }
    if (w === 'no' || w === 'without' || w === 'ohne') {
      no = true;
      continue;
    }
    if (/^(?:stopp?|sl|stop-?loss|target|tp|ziel)$/.test(w)) {
      const what = /^(?:s)/.test(w) ? 'stop' : 'target';
      if (no) {
        if (!put(what, `no ${what}`)) return null;
        no = false;
      } else {
        // "2% stop" says it the other way round.
        const last = all[i - 1] ?? '';
        if (/^\d+(?:\.\d+)?%$/.test(last) && out.stop === undefined && what === 'stop' && !/^\$?\d/.test(all[i + 1] ?? ''))
          out.stop = `stop ${last}`;
        else where = what;
      }
      continue;
    }
    if (no) return null;
    if (/^(?:loss|profit)$/.test(w) && where) continue;
    if (/^(?:entry|breakeven|einstand)$/.test(w) && where === 'stop') {
      if (!put('stop', 'stop entry')) return null;
      where = null;
      continue;
    }
    if (w === 'limit' || (w === 'at' && /^\$?\d/.test(all[i + 1] ?? '') && !where)) {
      where = 'price';
      continue;
    }
    const lever = /^(\d+(?:\.\d+)?)x$/.exec(w);
    if (lever) {
      if (!put('lever', w)) return null;
      continue;
    }
    if (/^(?:cross|isolated)$/.test(w)) {
      if (!put('mode', w)) return null;
      continue;
    }
    const n = /^(\$)?(\d+(?:\.\d+)?k?)(\$|%|r)?$/.exec(w);
    if (n) {
      if (where) {
        if (!put(where, `${where === 'price' ? 'at' : where} ${n[1] ?? ''}${n[2]}${n[3] === '$' ? '' : (n[3] ?? '')}`)) return null;
        where = null;
        continue;
      }
      if (n[3] === '%' && /^(?:stopp?|sl)$/i.test(all[i + 1] ?? '')) continue;
      if (n[3] === '%' || n[3] === 'r') return null;
      if (/^(?:leverage|lev|hebel)$/.test(all[i - 1]?.toLowerCase() ?? '')) {
        if (!put('lever', `${n[2]}x`)) return null;
        continue;
      }
      const behind = all[i + 1]?.toLowerCase() ?? '',
        unit = n[1] || n[3] === '$' || /^(?:usdc?|dollars?|bucks)$/.test(behind) ? '$' : '',
        then = /^(?:usdc?|dollars?|bucks|worth)$/.test(behind) ? '' : behind;
      if (!put('amount', { n: n[2]!, unit, ...(then === 'of' ? { of: true } : then && coinOf(then) ? { glued: true } : {}) })) return null;
      continue;
    }
    if (where && !FILL.test(w)) return null;
    // An unknown word may be the very thing that changes what is meant.
    if (coinOf(w)) {
      if (!put('coin', raw)) return null;
      continue;
    }
    if (!FILL.test(w)) return null;
  }
  return where || no ? null : out;
}

export type Restated =
  /** What it comes to, as one plain sentence. */
  | { readonly text: string }
  /** Two readings are left, or one that needs something said again. */
  | { readonly ask: string; readonly next: readonly string[] };
const written = (p: Piece): string => {
  const a = p.amount && `${p.amount.unit}${p.amount.n}`,
    front = p.amount && (p.amount.glued || p.amount.of);
  return [p.verb, front ? `${a}${p.amount!.of ? ' of' : ''}` : '', p.coin, front ? '' : a, p.lever, p.mode, p.price, p.stop, p.target]
    .filter(Boolean)
    .join(' ');
};
const numberIn = (t: string): number => Number(/\d+(?:\.\d+)?/.exec(t)?.[0] ?? 0) * (/k\b/.test(t) ? 1000 : 1);

/** Null: nothing is corrected here, or it is said in words that aren't read here. `coinOf`: whether a word names a coin in this sentence. */
export function restated(text: string, coinOf: (w: string) => boolean): Restated | null {
  const line = text
    // "Not 500 but 300", "300 not 500": what isn't meant goes.
    .replace(/\bnot\s+(\$?[\w.]+)(\s+(?:dollars?|bucks))?[\s,]+but\s+/gi, '$1$2 no wait ')
    .replace(/(\$?\b\d+(?:\.\d+)?k?)([\s,]+)not\s+\$?\d+(?:\.\d+)?k?\b(?!%|x)/gi, ' no wait $1 ')
    .replace(/\b([a-z]+)[\s,]+not\s+([a-z]+)\b/gi, (all, a: string, b: string) =>
      (coinOf(a) && coinOf(b)) || (OPENS.test(a.toLowerCase()) && OPENS.test(b.toLowerCase())) ? ` no wait ${a} ` : all,
    );
  TURN.lastIndex = 0;
  if (!TURN.test(line)) return null;
  const cuts = line.split(TURN).map((x) => x.replace(/^[\s,.;:!?-]+|[\s,;:!?-]+$/g, '').trim());
  // Whoever begins or ends with "wait" hasn't said yet what they want.
  const last = cuts.at(-1);
  if (!cuts[0] || !last) return null;
  const pieces: Piece[] = [];
  for (const cut of cuts) {
    if (!cut) continue;
    const one = pieceOf(cut, coinOf);
    if (!one) return null;
    // "You know", "and": nothing was said between two corrections.
    if (Object.keys(one).length) pieces.push(one);
  }
  if (pieces.length < 2 || !pieces.some((p) => p.verb)) return null;
  let now: Piece = pieces[0]!;
  for (const p of pieces.slice(1)) {
    const next: Piece = { ...now, ...p };
    if (p.amount) {
      const n = p.amount.n,
        // What this piece says again itself can't be what its number is for.
        others = (['stop', 'target', 'price', 'lever'] as const).filter((k) => now[k] && p[k] === undefined && /\d/.test(now[k])),
        share = (k: (typeof others)[number]): string => /[%rx]$/.exec(now[k]!)?.[0] ?? '',
        // "$1450" can be a price as well, where one was said. "300 of eth" and "2 eth" are how much, and so is what is said of another coin.
        loose =
          !p.amount.of &&
          !p.amount.glued &&
          (!p.coin || p.coin.toLowerCase() === now.coin?.toLowerCase()) &&
          (!p.amount.unit || others.some((k) => !share(k)));
      // "Long eth 500 stop 2%, no wait, 300" can only be the amount. "Stop 44000, no wait, 43000" can be both, so it is asked.
      if (loose && others.length && (others.some((k) => !share(k)) || numberIn(n) <= 100)) {
        const put = (k: (typeof others)[number]): Piece => ({
            ...next,
            amount: now.amount,
            [k]: k === 'lever' ? `${n}x` : `${k === 'price' ? 'at' : k} ${n}${share(k)}`,
          }),
          [only] = others;
        // No amount was said yet, so it takes the place of the one number there was: "stop 1400, no wait, 1450".
        if (!now.amount && others.length === 1 && (!share(only!) || numberIn(n) <= 20)) {
          now = put(only!);
          continue;
        }
        return {
          ask: `Which number should be changed to ${n}?`,
          next: [
            ...(now.amount || share(only!) ? [written({ ...next, amount: { ...(now.amount ?? p.amount), n } })] : []),
            ...others.map((k) => written(put(k))),
          ],
        };
      }
    }
    if (p.amount && now.amount) {
      // It counts what was counted before, and stands where it stood.
      const same = !p.amount.unit && !p.amount.glued && !p.amount.of && !p.coin;
      next.amount = same
        ? { ...now.amount, n: p.amount.n }
        : { ...p.amount, unit: p.amount.unit || (p.amount.glued ? '' : now.amount.glued ? '' : now.amount.unit) };
    }
    // "500 of eth, make that btc", "2 eth, no, sol": the amount stays as it was said. A price belongs to its coin.
    if (p.coin && now.coin && p.coin.toLowerCase() !== now.coin.toLowerCase()) {
      const old = (
        [
          ['stop', now.stop, p.stop],
          ['target', now.target, p.target],
          ['price', now.price, p.price],
        ] as const
      ).find(([, was, is]) => was && !is && /\d(?:k)?$/.test(was));
      if (old)
        return {
          ask: `${old[1]!.replace(/^at/, 'The price').replace(/^s/, 'S').replace(/^t/, 'T')} was for ${now.coin.toUpperCase()}. Say the ${old[0]} for ${p.coin.toUpperCase()}.`,
          next: [],
        };
      if (!p.amount && now.amount?.glued && !now.amount.unit) {
        const n = now.amount.n;
        return {
          ask: `${n} ${p.coin.toUpperCase()}, or $${n}?`,
          next: [written({ ...next, coin: p.coin }), written({ ...next, coin: p.coin, amount: { n, unit: '$' } })],
        };
      }
    }
    now = next;
  }
  return now.verb ? { text: written(now) } : null;
}
