/**
 * "Take half at 60,000 and the rest at 65,000": several targets, on the trade that is open or on a new one. How much closes at a price is always said by the
 * person: two prices without it are asked about. The engine judges the prices and the parts.
 */
import type { Aim, Dec, Draft, Position, Said } from '../../plug.ts';
import { add, cmp, div, mul, sign, sub } from '../dec.ts';
import { price } from '../format.ts';
import { evenly, nearestAt } from '../targets.ts';
import { label, type Shelf } from './markets.ts';
import { make, NEW } from './newer-lines.ts';
import { val, type Row, type Seen } from './rows.ts';
import { marketBy } from './typed.ts';
import { whichOf } from './which.ts';
import { aimWords, amountOf } from './words.ts';

const PRICE = String.raw`\$?(\d[\d.,]*k?)\b(?!\s?x\b)(\s?(?:%|percent))?`,
  SHARE = String.raw`(?:the\s+)?((?:other\s+)?half|rest|remainder|(?:a|one)\s+third|two\s+thirds|(?:a|one)\s+quarter|three\s+quarters|\d{1,3}(?:\.\d+)?\s?(?:%|percent))`,
  /** "Half at 60,000", "half of my btc at 60,000". */
  PART = String.raw`\b${SHARE}((?:\s+(?:of\s+)?(?!(?:at|and|then|stop|sl)\b)[a-z/-]+){0,4}?)\s*(?:\s(?:at|when it (?:hits|reaches)|once it (?:hits|reaches))|@)\s*${PRICE}`,
  /** A price and nothing else: "2%", "2 stop", "$1000 usd" and "3x" beside a target are a stop, a size and a leverage. */
  PLAIN = String.raw`\$?\d[\d.,]*k?\b(?![.,]?\d|\s*(?:%|percent|stop|sl\b|usdc?\b|dollars?|bucks|x\b))`,
  BARE = new RegExp(
    String.raw`\b(?:targets?|tps?|take[- ]?profits?)(?:\s+(?:for|on)\s+(?:my\s+)?[a-z]+)?(?:\s+(?:at|to|of))?\s+(${PLAIN}(?:(?:\s*(?:,|&)\s*(?:(?:and|then)\s+)?|\s+(?:and|then)\s+)(?:at\s+)?${PLAIN})+)`,
    'i',
  ),
  LEAD =
    /[\s,;]*\b(?:(?:and|with|then)\s+)*(?:(?:take(?:[- ]?profits?)?|tps?|targets?|close|sell|sells|scale out|get out|set)\s*)+(?:(?:of|at|on|is|are|to)\s*)*$/i,
  BETWEEN = /^[\s,;.]*(?:(?:and|then|plus|&)\s*)*(?:(?:take|close|sell|tp|target)\s*)?$/i,
  ASKS = /^(?:what|how|why|when|if|where|which|should|would|could|is|are|do|does|did|alert|alarm|tell|notify|ping|wake|same|show)\b/i;

interface Several {
  /** The same words without the targets. */
  readonly stem: string;
  /** "half at 60,000 and the rest at 65,000", as it was typed. */
  readonly said: string;
  readonly aims: readonly Aim[];
  /** What has to be asked first. */
  readonly off: string | null;
  readonly next: readonly string[];
}
const shareIn = (word: string, left: Dec): Dec | null => {
  const w = word.toLowerCase().replace(/\s+/g, ' ');
  if (/^(?:rest|remainder)$/.test(w)) return left;
  if (w.endsWith('half')) return '0.5';
  if (w.endsWith('quarters')) return '0.75';
  if (w.endsWith('quarter')) return '0.25';
  if (w.endsWith('thirds')) return div('2', '3', 'floor');
  if (w.endsWith('third')) return div('1', '3', 'floor');
  const n = amountOf(w.replace(/\s?(?:%|percent)$/, ''));
  return n && div(n, '100', 'floor');
};
/** Prices of one thing: written the same way, and none of them many times another. */
function alike(prices: readonly string[]): boolean {
  const all = prices.map((x) => amountOf(x.replace('$', '')));
  return (
    new Set(prices.map((x) => x.startsWith('$'))).size === 1 &&
    all.every((x) => x !== null && all.every((y) => y !== null && cmp(x, mul(y, '4', 'floor')) <= 0))
  );
}
export function severalTargets(typed: string): Several | null {
  const text = typed
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[.!]+$/, '');
  if (ASKS.test(text)) return null;
  const parts = [...text.matchAll(new RegExp(PART, 'gi'))];
  if (parts.length < 2) {
    const bare = BARE.exec(text);
    if (!bare || parts.length) return null;
    const at = [...bare[1]!.matchAll(new RegExp(PLAIN, 'gi'))].map((x) => x[0]!.replace(/[.,]+$/, '')),
      each = evenly(at.length),
      even = at.map((x, i) => `${i === at.length - 1 ? 'the rest' : at.length === 2 ? 'half' : `${each[i]}%`} at ${x}`).join(', '),
      coin = /\s(?:for|on)\s+(?:my\s+)?([a-z]+)/i.exec(bare[0])?.[1],
      stem = `${text.slice(0, bare.index)} ${text.slice(bare.index + bare[0].length)}${coin ? ` ${coin}` : ''}`.replace(/\s+/g, ' ').trim();
    // "Target 60000, 1000" and "target 60000 and $500": the other number is a size.
    if (!alike(at)) return null;
    return { stem, said: even, aims: [], off: 'How much closes at each?', next: [`${stem} take ${even}`.trim()] };
  }
  const first = parts[0]!,
    end = parts.at(-1)!,
    said = text.slice(first.index, end.index + end[0].length),
    around = `${text.slice(0, first.index).replace(LEAD, ' ')} ${parts.map((p) => p[2]!.replace(/\bof\b/gi, ' ')).join(' ')} ${text.slice(end.index + end[0].length)}`,
    stem = around
      .replace(/\s+/g, ' ')
      .replace(/^[\s,;]+|[\s,;]+$/g, '')
      .replace(/\s+,/g, ','),
    no = (off: string, next: readonly string[] = []): Several => ({ stem, said, aims: [], off, next });
  // Whatever stands between two of them would be left out in silence.
  if (parts.some((p, i) => i > 0 && !BETWEEN.test(text.slice(parts[i - 1]!.index + parts[i - 1]![0].length, p.index))))
    return no('I can’t read all of this. Say it like “take half at 60,000 and the rest at 65,000”.');
  if (parts.some((p) => p[4])) return no('Say each target as a price.');
  let left: Dec = '1';
  const aims: Aim[] = [];
  for (const p of parts) {
    const share = shareIn(p[1]!, left),
      at = amountOf(p[3]!.replace(/[.,]+$/, ''));
    if (!at || !share) return no('I can’t read one of these numbers.');
    left = sub(left, share);
    if (sign(share) <= 0 || sign(left) < 0) return no('Together that is more than the whole trade.');
    // Three times a third is all of it.
    const rest = sign(left) > 0 && cmp(left, '0.0001') < 0 ? left : '0';
    left = sub(left, rest);
    aims.push({ at, share: add(share, rest) });
  }
  return { stem, said, aims, off: null, next: [] };
}
/** It belongs to a new trade, and isn't about one that is open. */
export const newWithTargets = (text: string): Several | null => {
  const all = severalTargets(text);
  return all && NEW.test(all.stem) && /\d/.test(all.stem) ? all : null;
};
const offered = (s: Seen): boolean => val(s.plug.manyTargets?.read() ?? { is: 'unknown', why: '' }) === true;
const ONE = 'The exchange here takes one target, for all of a trade.';
const nearest = (side: Position['side'], aims: readonly Aim[]): Dec =>
  nearestAt(
    side,
    aims.map(({ at }) => ({ at, percent: '' })),
  )!;

/** A new trade with several targets: `read` reads the trade itself. Null: it is another sentence. */
export function readTargets(s: Seen, line: string, read: (line: string) => Said): Said | null {
  const all = newWithTargets(line);
  if (!all) return null;
  const base = read(all.stem),
    no = (words: string, next: readonly string[] = []): Said => ({
      draft: null,
      parts: base.parts,
      problems: [{ field: 'target', words, weight: 'stops' }],
      next: [...next],
    });
  if (!offered(s))
    return no(
      ONE,
      all.aims.map(({ at }) => `${all.stem} target ${at}`),
    );
  if (all.off) return no(all.off, all.next);
  const d = base.draft;
  // What is missing is asked with the targets still in the answer.
  if (!d) return { ...base, next: base.next.map((n) => `${n} take ${all.said}`) };
  if (d.do !== 'open' || d.spread || d.target !== 'none')
    return no('Several targets stand on one trade, without another target beside them.');
  return {
    ...base,
    draft: { ...d, target: nearest(d.side, all.aims), targets: all.aims },
    next: base.next.filter((n) => !/\b(?:target|tp)\b/i.test(n)).map((n) => `${n} take ${all.said}`),
  };
}

const AROUND =
    /^(?:please|on|for|my|the|a|an|at|of|with|set|put|add|use|take|profits?|targets?|tps?|close|sell|out|it|its|this|that|trade|position|long|short|and|then|i|want|to|can|you|scale|get|exit)$/i,
  STOP = new RegExp(
    String.raw`[\s,;]*\b(?:(?:and|with|then)\s+)*(?:(?:move|set|put)\s+)?(?:(?:the|my|a)\s+)?(?:stop(?:[- ]?loss)?|sl)(?:\s+(?:at|to|is))*\s+${PRICE}`,
    'i',
  );
export function targetsLine(s: Seen, names: Shelf, text: string): Row | null {
  const all = severalTargets(text);
  if (!all || newWithTargets(text)) return null;
  const stopped = STOP.exec(all.stem),
    stop = stopped && !stopped[2] ? amountOf(stopped[1]!.replace(/[.,]+$/, '')) : null,
    left = (stop ? all.stem.replace(stopped![0], ' ') : all.stem)
      .toLowerCase()
      .split(/[\s,;]+/)
      .filter((w) => w && !AROUND.test(w)),
    off = (words: string, next: readonly string[] = []): Row => make('targets', 'Take profit in parts', all.said, words, words, { next });
  if (!offered(s)) return off(ONE);
  const open = val(s.plug.positions.read());
  if (!open) return off('Your trades can’t be read right now.');
  const words = [...new Set(left)].join(' '),
    m = words ? marketBy(s, names, words) : null;
  if (words && !m) return off(`I don’t know “${words}”.`);
  const here = open.find((p) => p.market === s.here),
    held = m
      ? (open.find((p) => p.market === m.id) ?? open.find((p) => names.by.get(p.market)?.base === m.base))
      : (here ?? (open.length === 1 ? open[0] : undefined));
  if (!open.length || (m && !held))
    return off(m ? `You have no ${m.base} trade.` : 'You have no trade open. These targets stand on one that is.');
  if (!held) {
    const which = whichOf(
      'Which trade?',
      open.map((p) => `${text.trim()} on ${(names.by.get(p.market)?.base ?? p.market).toLowerCase()}`),
    );
    return off(which.words, which.next);
  }
  if (all.off) return off(all.off, all.next);
  const on = names.by.get(held.market),
    at = (x: Dec): string => price(x, on?.priceStep(x) ?? '0.01'),
    draft: Draft = { do: 'protect', market: held.market, stop: stop ?? 'keep', target: nearest(held.side, all.aims), targets: all.aims },
    problem = s.plug.preview(draft).problems.find((x) => x.weight === 'stops' && !x.reading)?.words ?? null,
    whole = cmp(add('0', ...all.aims.map((x) => x.share)), '1') >= 0;
  return make(
    'targets',
    `${on ? label(on, names.by) : held.market}: take profit in ${all.aims.length} parts`,
    [aimWords(all.aims, at), stop && `stop ${at(stop)}`, !whole && 'the rest waits for your stop'].filter(Boolean).join(' · '),
    problem,
    `${held.market}|${JSON.stringify([stop, all.aims])}`,
    { of: [held.market], ...(problem ? {} : { acts: [{ id: 'review', title: 'Review', do: { to: 'review', draft } }] }) },
  );
}
