/**
 * The covering reader. It reads a sentence only where it can account for every word in it: each one is known (`cover-words.ts`), and each one that means
 * something is used by the order that comes out. One word left over, and it says nothing; then others may try, and `cover-proof.ts` looks at what they
 * offer. It knows what the person has, so "my losing short" is the one trade that is both. Where the words fit two orders, or lack something, it asks
 * for exactly that. Every order still goes through the strict reader, and stands only where that one made the same of it.
 */
import type { Market, MarketId } from '../../plug';
import type { Asks, Heard, Want } from '../../plug/heard';
import type { Figure } from './talk-words';
import { tidy, untold } from './cover-tidy';
import { CAREFUL, COUNTS } from './cover-careful';
import { dealt, repeated, shared } from './cover-deal';
import { wordsOf, type Sort, type Word } from './cover-words';
import type { Hows } from './talk';
import { div, mul, ONE, parse, text, toStep, ZERO, type Amount, type Look, type Mine, type Pos } from './seen';

type Side = 'long' | 'short';
const HUNDRED = 100n * ONE,
  CENT = ONE / 100n;
/** Down to whole cents: never more than was said. */
const cents = (a: Amount): Amount => a - (a % CENT);
const percent = (of: Amount, c: Amount): Amount => (of * c) / HUNDRED;

/** A figure as a price: the way to read it that lies near the market, "48" for 48,000 too. Never one that is as good as another. */
function asPrice(v: Amount, or: readonly Amount[], mark: Amount): Amount {
  const fits = (k: Amount): boolean => k * 2n > mark && k < mark * 2n;
  if (fits(v)) return v;
  // "76, 72 and 68 cents": the first two lack their word.
  const others = [...new Set([...or, v * 1000n, ...(v >= 10n * ONE ? [v / 100n] : [])])].filter(fits);
  return others.length === 1 ? others[0]! : v;
}
/** How far a stop or a target lies, in the way it was said. */
type Level =
  | { is: 'price'; v: Amount; /** Other ways to read the same words. */ or: readonly Amount[] }
  | { is: 'percent'; v: Amount; /** Counted from where they got in. */ entry?: true }
  | { is: 'off'; v: Amount }
  | { is: 'margin'; v: Amount }
  | { is: 'money'; v: Amount }
  | { is: 'r'; v: Amount }
  | { is: 'entry' }
  | { is: 'none' };
type Size =
  | { is: 'usd'; v: Amount }
  | { is: 'units'; v: Amount }
  | { is: 'either'; v: Amount }
  | { is: 'margin'; v: Amount }
  | { is: 'free'; v: Amount }
  | { is: 'account'; v: Amount }
  | { is: 'risk'; v: Amount }
  | { is: 'risk share'; v: Amount }
  | { is: 'proceeds'; v: Amount }
  | { is: 'foreign' };
interface Named {
  readonly at: number;
  readonly said: string;
  readonly ms: readonly Market[];
  kind: 'coin' | 'trade' | null;
}
const GROUPS = [
  'win', 'lose', 'oldest', 'newest', 'biggest', 'smallest', 'best', 'worst', 'toplever', 'lowlever', 'stock', 'crypto', 'goods', 'index', 'nostop', 'withstop',
] as const; // prettier-ignore
type Group = (typeof GROUPS)[number];
interface Clause {
  readonly has: Set<Sort>;
  markets: Named[];
  sides: { side: Side; at: number; own: boolean }[];
  kind: 'coin' | 'trade' | null;
  groups: Set<Group>;
  /** "What isn't crypto." */
  nots: Set<Group>;
  many: boolean;
  count: Amount | null;
  part: Amount | null;
  /** The part was said as a percentage. */
  pct: boolean;
  size: Size | null;
  lever: Amount | null;
  stop: Level | null;
  target: Level | null;
  prices: Amount[];
  /** Other ways to read a figure: "47 8" is 47.8 and 47,800. */
  or: Map<Amount, readonly Amount[]>;
  when: { market: Named | null; price: Amount; way: 'up' | 'down' | null } | null;
  except: Clause | null;
  /** So much of it at this price, and so much at that one. */
  rungs: { size: Size; at: Amount }[];
  /** "By 2 dollars": how far something is moved. */
  by: { v: Amount; unit: 'price' | 'percent' } | null;
  /** "Out if it drops 3%": how far the price goes. A stop for a long, a target for a short. */
  swing: { v: Amount; down: boolean } | null;
  /** "My 10x long": the one that runs at that. */
  runs: Amount | null;
  /** "The trade and the coins", both of them. */
  two: boolean;
  /** Where the "if" stands. */
  asked: number;
  /** An amount that was only a bare number. */
  guess: Amount | null;
  /** The words themselves, for the few that decide by how they are said. */
  said: string;
  /** Of the loose ones, those said as money: "for 300", "mit 40". */
  paid: Set<Amount>;
  /** A figure whose job isn't clear. */
  loose: Figure[];
  /** What the words left unsaid or said twice. */
  clash: string | null;
}
const ask = (words: string, next: readonly string[] = []): Want => ({ is: 'ask', words, next });
/** Thrown inside, and caught at the door: a word nothing here accounts for. */
class Uncovered extends Error {}
const give = (why = ''): never => {
  throw new Uncovered(why);
};

const VERBS: ReadonlySet<Sort> = new Set([
  'buy',
  'sell',
  'close',
  'cancel',
  'flip',
  'alert',
  'out',
  'halve',
  'double',
  'add',
  'move',
  'keep',
]);
const MINE = /(?:^| )(?:my|mein\w*|the|den|dem|beim|die|der|das|this)$/;
/** Words that say nothing about the order by themselves, so that nothing has to use them. */
const QUIET: ReadonlySet<Sort> = new Set(['fill', 'and', 'end', 'it', 'at', 'to', 'of', 'by', 'do', 'trade', 'trades']);

/** The parts that are orders of their own. */
function parts(words: readonly Word[]): Word[][] {
  const cuts: Word[][] = [[]];
  for (const w of words) {
    if (w.sort === 'and' || w.sort === 'end') cuts.push([]);
    else cuts.at(-1)!.push(w);
  }
  // "… davon dann Bitcoin holen": what it is bought with belongs to the buying.
  for (let i = 0; i < cuts.length - 1; i++)
    if (cuts[i]!.some((w) => /^(?:davon|damit|dafuer|of that|with it)$/.test(w.said)) && cuts[i]!.every((w) => QUIET.has(w.sort)))
      cuts.splice(i, 2, [...cuts[i]!, ...cuts[i + 1]!]);
  const out: Word[][] = [];
  const is = (p: readonly Word[], ...s: Sort[]): boolean => p.some((w) => s.includes(w.sort));
  for (const p of cuts) {
    if (!p.length) continue;
    const last = out.at(-1);
    if (!last) {
      out.push(p);
      continue;
    }
    const deed =
        p.some((w) => VERBS.has(w.sort)) || ((is(p, 'do') || is(p, 'proceeds')) && is(p, 'market')) || (is(p, 'do') && is(p, 'proceeds')),
      // "Half of it now, and the rest at 50,000."
      own =
        deed ||
        (is(p, 'rest') && p.some((w) => w.fig) && is(last, 'close', 'sell', 'halve', 'out')) ||
        (is(last, 'close', 'out') && is(p, 'gain') && last.some((w) => w.fig) && p.some((w) => w.fig)) ||
        (is(last, 'close', 'out', 'sell', 'halve', 'flip', 'cancel') &&
          is(p, 'stop', 'target', 'lever', 'margin') &&
          p.some((w) => w.fig)) ||
        (is(p, 'market') && (is(p, 'long', 'short', 'stop', 'target', 'lever') || p.some((w) => w.fig))),
      before =
        last.some((w) => VERBS.has(w.sort)) ||
        (is(last, 'market', 'close', 'sell', 'buy', 'cancel', 'long', 'short', 'stop', 'alert') && last.some((w) => w.sort !== 'fill')),
      // "Wenn BTC auf 48000 fällt, kauf …" is one order.
      waits = is(last, 'when') && !last.some((w) => VERBS.has(w.sort) || w.sort === 'long' || w.sort === 'short');
    const figs = p.some((w) => w.fig);
    // "I'm short gold, make that half", "stock up my LINK, another 20 coins": the first names it, the second says what and how much.
    const bare =
      (!is(p, 'market', 'cancel', 'alert', 'proceeds', 'order') &&
        is(last, 'market', 'trades', 'trade', 'long', 'short', 'all', ...(GROUPS as readonly Sort[])) &&
        !last.some((w) => w.fig) &&
        (!last.some((w) => VERBS.has(w.sort)) || (is(last, 'add') && is(p, 'add')))) ||
      // "Half an Apple share, I'll buy that", "half the bitcoin bet, get rid".
      (!is(p, 'market', 'alert', 'proceeds', 'long', 'short') &&
        !figs &&
        !last.some((w) => VERBS.has(w.sort)) &&
        is(last, 'market', 'trades', 'trade', 'coin', 'all', 'order', ...(GROUPS as readonly Sort[])) &&
        !last.some(
          (w, i) =>
            is([w], 'long', 'short') &&
            !MINE.test(last[i - 1]?.said ?? '') &&
            !(is(last.slice(i - 1, i), 'market') && MINE.test(last[i - 2]?.said ?? '')) &&
            last.some((y) => y.fig),
        ));
    const verbs = p.some((w) => VERBS.has(w.sort)),
      // "… and the DOGE short": the same is done to that one.
      also =
        !verbs &&
        !figs &&
        !p.some((w) => w.odd) &&
        !is(p, 'do', 'stop', 'target', 'alert', 'order', 'proceeds', 'lever', 'margin') &&
        is(p, 'market', 'long', 'short', 'trades') &&
        is(last, 'close', 'cancel', 'flip', 'halve', 'sell', 'out') &&
        !last.some((w) => w.fig && w.fig.is !== 'S' && w.fig.is !== 'C'),
      // "No stop any more on HYPE, take it off": said twice.
      twice =
        !figs &&
        !is(p, 'market', 'long', 'short', 'stop', 'target', 'trade', 'trades', 'coin', 'proceeds') &&
        is(p, 'out', 'cancel') &&
        is(last, 'stop', 'target') &&
        is(last, 'none', 'fix') &&
        !last.some((w) => w.fig),
      // "Stop to 46,800 and target to 52,000 on Bitcoin": the name comes last.
      ahead =
        !is(last, 'market', 'long', 'short', 'trades', 'trade', 'cancel') &&
        is(last, 'stop', 'target') &&
        !last.some((w) => VERBS.has(w.sort) && w.sort !== 'move') &&
        is(p, 'market') &&
        is(p, 'stop', 'target') &&
        !is(p, 'long', 'short', 'buy');
    if (twice) continue;
    // "Zumachen: SOL Trade."
    if (
      last.some((w) => VERBS.has(w.sort)) &&
      last.every((w) => VERBS.has(w.sort) || QUIET.has(w.sort)) &&
      !is(last, 'trade', 'trades') &&
      !is(p, 'proceeds') &&
      is(p, 'market') &&
      !p.some((w) => VERBS.has(w.sort) && w.sort !== 'buy' && w.sort !== 'sell')
    ) {
      last.push(...p);
      continue;
    }
    if (own && before && !waits && !also && !ahead && !bare && !joined(last, p)) out.push(p);
    else last.push({ sort: 'end', can: new Set(['end']), said: ',' }, ...p);
  }
  // "Kauf 10 Sol, 5x, …": a first part with nothing to do in it belongs to the next.
  if (out.length > 1 && out[0]!.every((w) => QUIET.has(w.sort) || w.sort === 'fix')) out.splice(0, 2, [...out[0]!, ...out[1]!]);
  return out;
}
/** "Take half off and put the stop to entry", "if I lose 50, close it": more about the same trade. */
function joined(a: readonly Word[], b: readonly Word[]): boolean {
  const has = (p: readonly Word[], ...s: Sort[]): boolean => p.some((w) => s.includes(w.sort));
  if (has(b, 'market', 'cancel', 'alert', 'flip', 'proceeds', 'keep')) return false;
  if (
    (has(b, 'when') || b.some((w) => /^(?:if|wenn|falls|once|when|sobald) /.test(w.said))) &&
    has(b, 'loss', 'gain') &&
    has(a, 'long', 'short', 'buy')
  )
    return true;
  // "… and on the rest a stop at 1500" is a deed of its own.
  if (has(a, 'close', 'out', 'halve', 'sell') && b.some((w) => w.fig)) return false;
  return has(b, 'stop', 'target') && !has(b, 'long', 'short', 'buy', 'sell') && !has(b, 'trades');
}

const word = (sort: Sort, said: string, fig?: Figure): Word => ({ sort, can: new Set([sort]), said, ...(fig ? { fig } : {}) });
const ARTICLE = /^(?:an?|one|eins|ein\w{0,2}|nen?|another)$/;
/**
 * "Cut the SOL trade to a quarter": a quarter stays, so three quarters go. It is put as what goes, because every later rule reads a part that way.
 * Words that raise something, or that speak of a stop, a price or the leverage, keep their "to".
 */
export function downTo(words: readonly Word[]): Word[] {
  const w = [...words],
    edge = (y: Word | undefined): boolean => !y || y.sort === 'end' || y.sort === 'and';
  for (let i = 0; i < w.length; i++) {
    if (!/^(?:down to|back to|to|auf|bis auf|auf die|runter auf|zurueck auf)$/.test(w[i]!.said)) continue;
    let k = i + 1;
    while (w[k]?.sort === 'fill' && k < i + 4) k++;
    const f = w[k]?.fig;
    if (!f || (f.is !== 'S' && f.is !== 'C')) continue;
    const whole = f.is === 'S' ? ONE : HUNDRED;
    if (f.v <= ZERO || f.v >= whole) continue;
    let [a, b] = [i, k];
    while (!edge(w[a - 1])) a--;
    while (!edge(w[b + 1])) b++;
    const part = w.slice(a, b + 1);
    if (part.filter((y) => y.fig).length !== 1 || !part.some((y) => ['market', 'trade', 'trades', 'coin', 'it', 'all'].includes(y.sort)))
      continue;
    if (
      part.some((y) =>
        ['stop', 'target', 'lever', 'margin', 'buy', 'add', 'sell', 'up', 'order', 'limit', 'alert', 'when', 'free', 'account', 'proceeds', 'entry', 'double', 'except', 'risk', 'loss', 'gain'].includes(y.sort),
      ) ||
      part.some((y) => /^(?:raise|increas\w*|erhoeh\w*|vergroesser\w*|grow|boost|hoch\w*|falls?|faellt|drops?|rises?|steigt|goes|geht)$/.test(y.said))
    )
      continue; // prettier-ignore
    let told = false;
    for (let n = a; n <= b; n++) {
      if (n >= i && n <= k) continue;
      if (!['out', 'move', 'do', 'down', 'close', 'halve', 'short'].includes(w[n]!.sort)) continue;
      // The side of the trade itself stays: "my SOL short".
      if (w[n]!.sort === 'short' && !/^(?:runter|down|lower)$/.test(w[n]!.said)) continue;
      w[n] = told ? word('fill', w[n]!.said) : word('out', 'reduce');
      told = true;
    }
    w[i] = word('by', 'by');
    w[k] = word('fig', w[k]!.said, { is: f.is, v: whole - f.v, or: [] });
    if (!told) w.splice(a, 0, word('out', 'reduce'));
  }
  return w;
}
/** Ways of saying things that spread over several words, brought into the one form the rest reads. */
export function shaped(words: readonly Word[]): Word[] {
  const w = [...words],
    can = (i: number, ...s: Sort[]): boolean => !!w[i] && s.some((x) => w[i]!.can.has(x)),
    ends = (i: number): boolean => !w[i] || can(i, 'end', 'and', 'except', 'fix', 'of');
  for (let i = 0; i < w.length; i++) {
    const x = w[i]!;
    // "Mach alles zu": the end of the sentence says what is done.
    if (x.said === 'zu' && ends(i + 1)) w[i] = word('close', 'zu');
    // "The Link holding": the coins, and of what can't be owned here the trade.
    if (/^holdings?$/.test(x.said) && w[i - 1]?.coin)
      w[i] = word(w[i - 1]!.coin!.ms.some((m) => m.kind === 'spot') ? 'coin' : 'trade', x.said);
    // "Mach den Short zu, der im Minus ist", with or without the comma.
    if (
      x.said === 'zu' &&
      /^(?:der|die|das|den|wo|was)(?: |$)/.test(w[i + 1]?.said ?? '') &&
      w.slice(0, i).some((y) => /^mach\w*$/.test(y.said)) &&
      !w.slice(i + 1, i + 4).some((y) => y.fig)
    )
      w[i] = word('close', 'zu');
    // "Half the size" halves it, "given the size of that" doesn't.
    if (
      /^(?:so gross|so klein|as big|the size)$/.test(x.said) &&
      !(w[i - 1]?.fig?.is === 'S' || /^(?:halb|half)$/.test(w[i - 1]?.said ?? ''))
    )
      w[i] = word('fill', x.said);
    // "Drop my SOL coins" lets go of them, "drop 200 on ETH" puts it in.
    if (
      x.said === 'drop' &&
      w
        .slice(i + 1, i + 6)
        .some(
          (y, k) =>
            (y.sort === 'market' || y.sort === 'trades' || y.sort === 'coin' || (GROUPS as readonly string[]).includes(y.sort)) &&
            !w.slice(i + 1, i + 1 + k).some((z) => z.fig && z.fig.is !== 'S' && z.fig.is !== 'C'),
        ) &&
      w.slice(i + 1, i + 5).some((y) => MINE.test(y.said) || y.sort === 'all')
    )
      w[i] = word('close', x.said);
    // "I should like to": no condition. "Should BTC fall" is one.
    if (
      /^(?:should|sollte)$/.test(x.said) &&
      !(i === 0 || can(i - 1, 'end', 'and')) &&
      !(can(i + 1, 'it', 'market') && !/^(?:i|we|ich|wir)$/.test(w[i + 1]?.said ?? ''))
    )
      w[i] = word('fill', x.said);
    // "The biggest loss" is the worst of them, "the biggest profit" the best.
    if (x.sort === 'biggest' && can(i + 1, 'loss', 'lose', 'gain', 'win') && !w[i + 2]?.fig)
      w.splice(i, 2, word(can(i + 1, 'loss', 'lose') ? 'worst' : 'best', `${x.said} ${w[i + 1]!.said}`));
    // "I'd rather …": no change of mind.
    if (x.said === 'rather' && /^(?:id|i would|would|we would|wed|i)$/.test(w[i - 1]?.said ?? '')) w[i] = word('fill', x.said);
    // "A safety net under my trade."
    if (
      x.said === 'under' &&
      MINE.test(w[i + 1]?.said ?? '') &&
      !w.slice(i + 1, i + 3).some((y) => y.fig) &&
      w.slice(i + 1, i + 4).some((y) => y.sort === 'trade' || y.sort === 'market')
    )
      w[i] = word('fill', x.said);
    // "Betting on a drop": down, and nothing that is put somewhere.
    if (/^(?:drop|fall|rise|climb|jump|pump|dump)$/.test(x.said) && /^an?$/.test(w[i - 1]?.said ?? '') && w[i - 2]?.said === 'on')
      w[i] = word(
        can(i + 1, 'to') ? (/^(?:drop|fall|dump)$/.test(x.said) ? 'down' : 'up') : /^(?:drop|fall|dump)$/.test(x.said) ? 'short' : 'long',
        x.said,
      );
    // "A 3% stop and a 10% take profit on it."
    if (/^(?:take profits?|profits?) on$/.test(x.said) && x.sort === 'close' && w[i - 1]?.fig?.is === 'C') w[i] = word('target', x.said);
    // "Fifty dollars flat."
    if (/^(?:glatt|flat)$/.test(x.said) && w[i - 1]?.fig) w[i] = word('fill', x.said);
    // "Now is the dip": a thing, and no direction.
    if (
      /^(?:dip|rise|climb)$/.test(x.said) &&
      /^(?:the|der|den|dem|this|that|ein|a|kleiner?)$/.test(w[i - 1]?.said ?? '') &&
      !can(i - 2, 'do', 'trade') &&
      !(can(i + 1, 'to') && w[i + 2]?.fig)
    )
      w[i] = word('fill', x.said);
    // "Steigt Gold auf 3700, eröffnen Sie …": an "if" without the word.
    if (
      /^(?:steigt|faellt|sinkt|klettert|erreicht|rutscht)$/.test(x.said) &&
      i === 0 &&
      w.slice(1, 4).some((y) => y.sort === 'market') &&
      w.some((y) => y.fig) &&
      can(w.findIndex((y) => y.fig) + 1, 'end') &&
      !w.some((y) => y.sort === 'when')
    )
      w.splice(0, 0, word('when', 'wenn'));
    // "But not", "aber": the sentence goes on. After "all" it leaves something out.
    if (
      x.said === 'but' &&
      !(
        w.slice(0, i).some((y) => ['all', 'trades', 'long', 'short'].includes(y.sort)) &&
        w.slice(i + 1, i + 4).some((y) => y.sort === 'market')
      )
    )
      w[i] = word('end', x.said);
    // "One more share."
    if (/^(?:one|an?|eine?n?)$/.test(x.said) && can(i + 1, 'add') && can(i + 2, 'unit'))
      w.splice(i, 2, word('add', 'more'), word('fig', x.said, { is: 'N', v: ONE, or: [] }));
    // "The half", "das halbe Stück": half of what is there.
    if (x.fig?.is === 'S' && /^(?:das|the|die)$/.test(w[i - 1]?.said ?? '') && /^(?:stueck|ding|thing|piece)$/.test(w[i + 1]?.said ?? ''))
      w.splice(i + 1, 1);
    // "Um no go long": somebody changing their mind, and no "no stop".
    if (
      /^(?:no|ne|nee|nein|nope)$/.test(x.said) &&
      i > 0 &&
      !w.slice(i + 1, i + 3).some((y) => ['stop', 'target', 'lever', 'limit', 'coin', 'add'].includes(y.sort))
    )
      w[i] = word('fix', x.said);
    // "47 8" is 47.8, or 47,800.
    if (
      x.fig?.is === 'N' &&
      w[i + 1]?.fig?.is === 'N' &&
      x.fig.v >= 10n * ONE &&
      x.fig.v < 1000n * ONE &&
      x.fig.v % ONE === ZERO &&
      w[i + 1]!.fig!.v < 10n * ONE &&
      w[i + 1]!.fig!.v % ONE === ZERO
    ) {
      const v = x.fig.v + w[i + 1]!.fig!.v / 10n;
      w.splice(i, 2, word('fig', x.said, { is: 'N', v, or: [v * 1000n] }));
    }
    // "Falls BTC …" in German is "if", and no fall.
    if (
      x.said === 'falls' &&
      (i === 0 || can(i - 1, 'end', 'and', 'fix', 'alert') || (can(i + 1, 'market') && !can(i - 1, 'market', 'it')))
    )
      w[i] = word('when', x.said);
    // "Aber den Long stehen lassen": the sentence goes on.
    if (x.said === 'aber' && !can(i + 1, 'not')) w[i] = word('end', x.said);
    // "From eight to four", "40 instead of 30", "not thirty percent": what it was, or isn't.
    if ((can(i, 'of') || x.said === 'from') && w[i + 1]?.fig && can(i + 2, 'to') && w.slice(i + 3, i + 5).some((y) => y.fig))
      w.splice(i, 2);
    if (x.sort === 'statt' || (x.sort === 'not' && w[i + 1]?.fig)) {
      const n = w.findIndex((y, k) => k > i && !['fill', 'it', 'at', 'to', 'of'].includes(y.sort));
      if (n > 0 && w[n]!.fig && w.slice(0, i).some((y) => y.fig)) w.splice(i, n - i + 1);
      else if (n > 0 && w[n]!.sort === 'market' && w.slice(0, i).some((y) => y.sort === 'market')) w.splice(i, n - i + 1);
      if (i >= w.length) break;
    }
    // "The SOL, uh, the XRP."
    if (
      /^(?:aehm?|uhm?|um|er|eh|hm)$/.test(x.said) &&
      (can(i - 1, 'market') || can(i - 2, 'market')) &&
      w.slice(i + 1, i + 4).some((y) => y.sort === 'market')
    )
      w[i] = word('fix', x.said);
    // "A litecoin", "nen Bitcoin": one of it.
    if (
      ARTICLE.test(x.said) &&
      (x.sort === 'fill' || x.sort === 'trade') &&
      can(i + 1, 'market') &&
      w[i + 1]!.coin!.said.length > 2 &&
      !can(i + 2, 'long', 'short', 'trade', 'coin', 'order', 'stop') &&
      !w.some(
        (y, k) => (y.fig?.is === 'D' || y.fig?.is === 'N') && !['at', 'to', 'down', 'up', 'under', 'over'].includes(w[k - 1]?.sort ?? ''),
      ) &&
      w.some((y) => y.sort === 'buy')
    )
      w.splice(i, 1, word('fig', x.said, { is: 'N', v: ONE, or: [] }), word('unit', 'unit'));
    // "The stop at 281, at 282 please": one of the two.
    if (
      x.fig &&
      can(i - 1, 'at') &&
      ['stop', 'target'].includes(w[i - 2]?.sort ?? '') &&
      can(i + 1, 'end') &&
      can(i + 2, 'at') &&
      w[i + 3]?.fig &&
      w[i + 3]!.fig!.is !== 'X' &&
      w.slice(i + 4).every((y) => y.sort === 'fill' || y.sort === 'end')
    )
      throw new Asked(ask(`${text(x.fig.v)} or ${text(w[i + 3]!.fig!.v)}?`));
    // "When it's down to forty": where it goes, and no loss.
    if (x.sort === 'loss' && /(?:^| )(?:down|unten|runter)$/.test(x.said) && can(i + 1, 'to') && w[i + 2]?.fig) w[i] = word('down', x.said);
    // "Sobald es auf 95 ist …, halt erst bei 94."
    if (/^(?:erst|only|not until)$/.test(x.said) && can(i + 1, 'at') && w[i + 2]?.fig && w.slice(0, i).some((y) => y.sort === 'when'))
      throw new Asked(ask(`At ${text(w[i + 2]!.fig!.v)}, or at the price before it?`));
    // "Google, the one at two ninety": which one it is, and no price to buy at.
    if (
      x.sort === 'market' &&
      /^(?:the one|die|der|das)$/.test(w[can(i + 1, 'end') ? i + 2 : i + 1]?.said ?? '') &&
      can(can(i + 1, 'end') ? i + 3 : i + 2, 'at') &&
      w[can(i + 1, 'end') ? i + 4 : i + 3]?.fig
    )
      give('the one at a price');
    // "If it loses 1500": there is where it goes.
    if (
      x.sort === 'loss' &&
      /^(?:loses?|looses?|verliert)$/.test(x.said) &&
      w[i + 1]?.fig?.is === 'N' &&
      can(i - 1, 'it', 'market', 'when') &&
      w.slice(0, i).some((y) => y.sort === 'when')
    )
      w[i] = word('down', 'drops to');
    // "Sixty dollars on Google going down, …": which way it goes, and no price.
    if (
      (x.sort === 'down' || x.sort === 'up') &&
      /^(?:to )?(?:go|going|goes|falling|rising|fall|rise|climb|climbing|drop|dropping)(?: (?:up|down))?$/.test(x.said) &&
      can(i - 1, 'market') &&
      !w[i + 1]?.fig &&
      !can(i + 1, 'to', 'by', 'at', 'under', 'over')
    ) {
      let a = i - 1;
      while (a >= 0 && w[a]!.sort !== 'end' && w[a]!.sort !== 'and') a--;
      const front = w.slice(a + 1, i);
      if (
        front.some((y) => y.fig?.is === 'D' || y.fig?.is === 'N') &&
        !front.some((y) => ['when', 'long', 'short', 'move', 'alert', 'stop', 'target', 'close', 'sell', 'out'].includes(y.sort))
      )
        w[i] = word(x.sort === 'down' ? 'short' : 'long', x.said);
    }
    // "I bought LINK for 100": what was done once. "Sell the LINK I bought": which ones.
    if (
      /^(?:bought|shorted|longed|sold|closed)$/.test(x.said) &&
      w.slice(Math.max(0, i - 3), i).some((y) => /^(?:i|ive|i have|we|weve|he|she|they)$/.test(y.said))
    ) {
      if (!w.some((y, k) => k !== i && VERBS.has(y.sort))) give('what was done once');
      w[i] = word('fill', x.said);
    }

    // "Kauf meinen Short zurück": closed, and nothing is bought.
    if (/^(?:zurueck|back)$/.test(x.said)) {
      const k = w.slice(0, i).findLastIndex((y) => y.sort === 'buy' && /^(?:kauf\w*|buy|get)$/.test(y.said));
      if (k >= 0 && w.slice(k, i).some((y) => y.sort === 'short') && !w.slice(k, i).some((y) => y.sort === 'end'))
        w[k] = word('close', w[k]!.said);
    }
    // "Nimm 200 Dollar vom Bitcoin runter": out of it.
    if (
      /^(?:runter|weg|raus|ab)$/.test(x.said) &&
      w.slice(0, i).some((y) => /^(?:nimm|nehm\w*|hol\w*|take)$/.test(y.said)) &&
      w.slice(0, i).some((y) => /^(?:von|vom|from|off|bei)$/.test(y.said)) &&
      w.slice(0, i).some((y) => y.fig) &&
      !can(i + 1, 'to')
    )
      w[i] = word('out', x.said);
    // "Remove the take profit on my Bitcoin": the target, and no closing.
    if (/^(?:take profits?|profits?) on$/.test(x.said) && x.sort === 'close' && /^(?:the|my|that)$/.test(w[i - 1]?.said ?? ''))
      w[i] = word('target', x.said);
    // "Double leverage" is 2x.
    if (
      /^(?:double|doppelte\w*|zweifache\w*|triple|dreifache\w*)$/.test(x.said) &&
      can(i + 1, 'lever') &&
      w.some((y) => y.fig?.is === 'D' || y.fig?.is === 'N') &&
      w.some((y) => y.sort === 'long' || y.sort === 'short')
    )
      w[i] = word('fig', x.said, { is: 'X', v: (/^(?:tri|drei)/.test(x.said) ? 3n : 2n) * ONE, or: [] });
    // "Shortposition über 450 Dollar": of so much, and no price that is passed.
    if (x.said === 'ueber' && w[i + 1]?.fig?.is === 'D' && can(i - 1, 'trade', 'order', 'long', 'short')) w[i] = word('fill', x.said);
    // "Am 2. bin ich wieder da": a day.
    if (x.fig?.is === 'N' && w[i - 1]?.said === 'am') w[i] = word('unknown', x.said);
    // "Sicher bei 82 Cent ab."
    if (/^(?:sicher|sichere)$/.test(x.said) && can(i + 1, 'at') && w[i + 2]?.fig && w.slice(i + 3, i + 5).some((y) => y.said === 'ab')) {
      w[i] = word('stop', x.said);
      w.splice(
        w.findIndex((y, k) => k > i + 2 && y.said === 'ab'),
        1,
      );
    }
    // "Toss fifty into Bitcoin" puts it in, "toss my Bitcoin" lets it go.
    if (
      /^(?:toss|dump|throw|chuck|sling|bin|boot)$/.test(x.said) &&
      x.sort === 'close' &&
      w[i + 1]?.fig &&
      w.slice(i + 2, i + 5).some((y) => /^(?:into|in|on|onto|at)$/.test(y.said))
    )
      w[i] = word('do', x.said);
    // "Some to go with the forty I already own": what is there, and no amount.
    if (
      /^(?:i )?(?:already|schon|bereits)(?: |$)/.test(x.said) &&
      w.slice(Math.max(0, i - 4), i).some((y) => y.fig && y.fig.is !== 'X' && y.fig.is !== 'C') &&
      !w.slice(0, i).some((y) => ['sell', 'close', 'out', 'move'].includes(y.sort))
    )
      give('what they have already');
    // "Sol down to 54, then short ether for 100."
    if (/^(?:dann|then)$/.test(x.said) && !w.slice(0, i).some((y) => y.sort === 'when')) {
      let a = i - 1;
      while (a >= 0 && w[a]!.sort === 'end') a--;
      const to = a;
      while (a >= 0 && w[a]!.sort !== 'end' && w[a]!.sort !== 'and') a--;
      const p = w.slice(a + 1, to + 1);
      if (
        p.some((y) => y.sort === 'market') &&
        p.some((y) => y.sort === 'up' || y.sort === 'down' || /^(?:runter|hoch|rauf|down|up)(?: |$)/.test(y.said)) &&
        p.filter((y) => y.fig).length === 1 &&
        p.every((y) => y.fig || ['market', 'up', 'down', 'to', 'at', 'fill', 'it'].includes(y.sort))
      ) {
        w.splice(a + 1, 0, word('when', 'when'));
        i++;
      }
    }
    // "At 12 cents, er, eleven": a slip, and no German "er".
    if (
      /^(?:er|uh|uhm?|um|aehm?|eh)$/.test(x.said) &&
      can(i - 1, 'end', 'fig') &&
      (can(i + 1, 'end') || !/^(?:er|um)$/.test(x.said)) &&
      w.slice(0, i).some((y) => y.fig) &&
      w.slice(i + 1, i + 4).some((y) => y.fig)
    )
      w[i] = word('fix', x.said);
    // "Halt, nur die Bitcoin-Order": somebody stopping themselves.
    if (x.said === 'halt')
      w[i] = word(
        can(i - 1, 'end') && (ends(i + 1) || can(i + 1, 'only')) ? 'fix' : can(i - 1, 'do', 'close') || ends(i + 1) ? 'fill' : 'keep',
        x.said,
      );
    const kind = can(i + 2, 'unit') || can(i + 2, 'coin') ? i + 2 : i + 1,
      counts = can(kind, 'unit') || (can(kind, 'coin') && /coin$|muenze$/.test(w[kind]!.said)),
      before = w[i - 1]?.fig ?? (can(i - 1, 'of') ? w[i - 2]?.fig : undefined);
    // "Long with a stop at 45": a stop, and no trade that has one.
    if (x.sort === 'withstop' && w.slice(i + 1, i + 7).some((y) => y.fig)) w[i] = word('stop', 'stop');
    // "Long Linde, äh, Link": what was only a slip.
    if (
      x.sort === 'unknown' &&
      (/^(?:aehm?|uhm?|eh|um|er)$/.test(w[i + 1]?.said ?? '') ||
        (can(i + 1, 'end') && /^(?:aehm?|uhm?|eh|um|er)$/.test(w[i + 2]?.said ?? ''))) &&
      w.slice(i + 1, i + 5).some((y) => y.sort === 'market')
    )
      w[i] = word('fill', x.said);
    if (
      x.sort === 'unknown' &&
      can(i + 1, 'fix', 'end') &&
      w.slice(i + 1, i + 3).some((y) => y.sort === 'fix') &&
      w.slice(i + 2).some((y) => y.sort === 'market')
    )
      w[i] = word('fill', x.said);
    // "One Nvidia share", "ein Fass", "eins".
    if (
      ARTICLE.test(x.said) &&
      !before &&
      ((counts && (kind === i + 1 || can(i + 1, 'market')) && !(can(kind, 'coin') && !/^(?:one|eine?n?)$/.test(x.said))) ||
        x.said === 'eins')
    ) {
      w[i] = word('fig', x.said, { is: 'N', v: ONE, or: [] });
      if (kind === i + 2) w.splice(i + 1, 2, w[i + 2]!, w[i + 1]!);
      else if (x.said === 'eins') w.splice(i + 1, 0, word('unit', 'unit'));
    }
    // "Half a dollar."
    if (x.fig?.is === 'S' && w[i + 1]?.fig?.is === 'D' && w[i + 1]!.fig!.v === ONE)
      w.splice(i, 2, word('fig', x.said, { ...x.fig, is: 'D' }));
    // "Half a coin", "a tenth of an ether", "ein halbes Fass": so much of one, and no part of what somebody has.
    // "Take half an ether", "an halben Ether".
    if (
      w[i]!.fig?.is === 'S' &&
      x.fig &&
      ARTICLE.test(w[i - 1]?.said ?? '') &&
      can(i + 1, 'market') &&
      x.fig.v < ONE &&
      /^(?:an?|nen|einen?)$/.test(w[i - 1]!.said)
    )
      w.splice(i, 1, word('fig', x.said, { ...x.fig, is: 'N' }), word('unit', 'unit'));
    if (w[i]!.fig?.is === 'S' && x.fig) {
      let n = i + 1;
      if (can(n, 'of') && ARTICLE.test(w[n + 1]?.said ?? '')) n++;
      const one = ARTICLE.test(w[n]?.said ?? '');
      if (one) n++;
      if (one && /^(?:dollars?|bucks?)$/.test(w[n]?.said ?? '')) w.splice(i, n - i + 1, word('fig', x.said, { ...x.fig, is: 'D' }));
      else if (can(n, 'unit', 'coin') && (one || can(n, 'unit'))) w.splice(i, n - i, word('fig', x.said, { ...x.fig, is: 'N' }));
      else if (one && can(n, 'market')) w.splice(i, n - i, word('fig', x.said, { ...x.fig, is: 'N' }), word('unit', 'unit'));
    }
  }
  return w;
}
/** A word for several of them, by its form. */
const PLURAL =
  /^(?:winners|losers|stocks|cryptos|commodities|metals|shorts|longs|equities|kryptos|\w+ (?:trades|positions)|\w+(?:trades|positionen))$/;

function clauseOf(words: readonly Word[]): Clause {
  const c: Clause = {
      has: new Set(), markets: [], sides: [], kind: null, groups: new Set(), nots: new Set(), many: false, count: null, part: null, pct: false, size: null, lever: null, stop: null,
      target: null, prices: [], or: new Map(), when: null, except: null, rungs: [], by: null, swing: null, runs: null, said: words.map((x) => x.said).join(' '), loose: [], paid: new Set(), clash: null, two: false, guess: null, asked: words.findIndex((x) => x.sort === 'when'),
    }, // prettier-ignore
    used = new Set<number>(),
    w = words,
    use = (...n: number[]): void => n.forEach((i) => used.add(i)),
    can = (i: number, ...s: Sort[]): boolean => !!w[i] && s.some((x) => w[i]!.can.has(x)),
    is = (i: number, ...s: Sort[]): boolean => !!w[i] && s.includes(w[i]!.sort),
    /** The nearest word in this direction that isn't only a filler, and how it is reached. */
    near = (i: number, step: 1 | -1, over: ReadonlySet<Sort> = new Set(['fill', 'it', 'bound'])): number => {
      let n = i + step;
      while (w[n] && over.has(w[n]!.sort)) n += step;
      return n;
    },
    grouped = (i: number): boolean => !!w[i] && w[i]!.sort !== 'unit' && (GROUPS as readonly string[]).some((g) => can(i, g as Sort));
  // What stays out of it: everything behind "except".
  const but = w.findIndex((x) => x.sort === 'except');
  if (but >= 0) {
    const rest = w.slice(but + 1);
    if (!rest.length) give('except what');
    const late = rest.findIndex((x) => x.sort === 'close'),
      head = clauseOf([...w.slice(0, but), ...(late >= 0 ? rest.slice(late) : [])]);
    head.except = clauseOf(late >= 0 ? rest.slice(0, late) : rest);
    head.has.add('except');
    return head;
  }
  /** Theirs, by the words before it: "my only losing long", "the short", and not "a long". */
  const own = (i: number): boolean => {
    for (let k = i - 1; k >= 0 && k > i - 7; k--) {
      if (MINE.test(w[k]!.said) || is(k, 'only', 'all', 'both') || grouped(k)) return true;
      if (!is(k, 'fill', 'market', 'fig', 'it')) return false;
    }
    return false;
  };
  w.forEach((x, i) => {
    c.has.add(x.sort);
    if (x.sort === 'unknown') give(x.said);
    if (x.sort === 'market') {
      const next = near(i, 1),
        prev = near(i, -1),
        kind = can(next, 'coin') || can(prev, 'coin') ? 'coin' : can(next, 'trade', 'trades') ? 'trade' : null;
      if (can(next, 'coin')) use(next);
      if (can(prev, 'coin') && !is(prev, 'market')) use(prev);
      c.markets.push({ at: i, said: x.coin!.said, ms: x.coin!.ms, kind });
      use(i);
    }
    if (is(i, 'long', 'short')) {
      const many = /^(?:long|short)s$/.test(x.said);
      c.sides.push({ side: x.sort as Side, at: i, own: many || own(i) });
      if (many) c.many = true;
      use(i);
    }
    if (x.sort === 'trades' || PLURAL.test(x.said)) c.many = true;
  });
  // "The sale of the four HYPE" too.
  if (
    /^(?:(?:und|and|bitte|please) )?(?:den|die|der|the|my|mein\w*) (?:verkauf|kauf|sale|purchase|sell|buy) (?:von|vom|of|ueber|for|fuer) /.test(
      c.said,
    )
  )
    c.has.add('order');
  // "My HYPE sell" is an order that waits.
  if (/(?:^| )(?:my|the|den|die|mein\w*) M\d+ (?:buy|sell|kauf|verkauf|sale|purchase)(?: |$)/.test(c.said)) c.has.add('order');
  // One name said twice: "a tenth of an ether to my eth long".
  if (c.markets.length > 1 && c.markets.every((n) => n.ms[0]!.base === c.markets[0]!.ms[0]!.base))
    c.markets = [{ ...c.markets[0]!, kind: c.markets.map((n) => n.kind).find((k) => k) ?? null }];
  // "100 at 58, 100 at 55 and 100 at 52."
  const figs = w.flatMap((x, i) => (x.fig && !['X', 'R', 'S', 'C'].includes(x.fig.is) ? [i] : [])),
    pairs = (from: number): boolean =>
      figs.length - from >= 4 &&
      (figs.length - from) % 2 === 0 &&
      figs.slice(from).every((i, k) => k % 2 === 0 || w.slice(figs[from + k - 1]! + 1, i).some((y) => y.can.has('at')));
  let first = c.has.has('stop') || c.has.has('target') || c.has.has('alert') ? -1 : ([0, 1, 2].find((k) => pairs(k)) ?? -1);
  if (first > 0) {
    // What stands before them is their sum, or how many there are.
    const sum = figs.slice(first).reduce((t, i, k) => (k % 2 ? t : t + w[i]!.fig!.v), ZERO);
    for (const i of figs.slice(0, first)) {
      const v = w[i]!.fig!.v,
        unit = i + 1;
      if (
        v !== sum &&
        !(v === BigInt((figs.length - first) / 2) * ONE && (can(near(i, 1), 'steps') || is(near(i, 1), 'order', 'limit', 'buy', 'sell')))
      ) {
        c.clash ??= 'How much should it be? The amounts don’t add up.';
        first = -1;
        break;
      }
      if (v !== sum && can(near(i, 1), 'steps')) use(near(i, 1));
      if (can(unit, 'unit')) use(unit);
      use(i);
    }
  }
  if (first >= 0) {
    for (let k = first; k < figs.length; k += 2) {
      const [a, b] = [w[figs[k]!]!.fig!, w[figs[k + 1]!]!.fig!],
        unit = [figs[k]! + 1, figs[k]! + 2].find((n) => can(n, 'unit', 'coin'));
      if (a.is === 'F' || b.is === 'F') give('ladder');
      if (unit !== undefined) use(unit);
      c.rungs.push({ size: { is: a.is === 'D' ? 'usd' : unit !== undefined ? 'units' : 'either', v: a.v }, at: b.v });
      c.or.set(b.v, b.or);
      use(figs[k]!, figs[k + 1]!);
    }
  }
  if (c.rungs.length) {
    // "$600 into S&P longs": the new ones, and none of theirs.
    c.sides = c.sides.map((d) => ({ ...d, own: false }));
    c.many = false;
  }
  // Whose level a figure is: the last one that was named, until it has one.
  let level: 'stop' | 'target' | null = null,
    named = -1;
  const put = (what: 'stop' | 'target', l: Level): void => {
    if (c[what] && c[what]!.is !== 'none') c.clash ??= `Which ${what}? There are two.`;
    c[what] = l;
    level = null;
  };
  const size = (z: Size): void => {
    if (c.size) c.clash ??= 'How much should it be? There are two amounts.';
    c.size ??= z;
  };
  /** The words that belong to this figure: from the one before it to the next thing that is named. */
  const about = (i: number): number[] => {
    let a = i - 1,
      b = i + 1;
    while (a >= 0 && !w[a]!.fig && !is(a, 'market', 'long', 'short')) a--;
    while (w[b] && !w[b]!.fig && !is(b, 'end', 'and', 'market', 'stop', 'target', 'long', 'short')) b++;
    return Array.from({ length: b - a - 1 }, (_x, k) => a + 1 + k).filter((k) => k !== i);
  };
  for (let i = 0; i < w.length; i++) {
    const x = w[i]!,
      prev = near(i, -1),
      next = near(i, 1);
    if (is(i, 'stop', 'target') && !used.has(i)) {
      const what = x.sort as 'stop' | 'target';
      if (can(prev, 'none') || (can(i - 1, 'fix') && /^(?:no|kein\w*)$/.test(w[i - 1]!.said))) {
        put(what, { is: 'none' });
        use(i, prev, i - 1);
        continue;
      }
      level = what;
      named = i;
      use(i);
      continue;
    }
    if (
      x.fig &&
      /(?:^| )(?:for|fuer|mit|with)$/.test(
        w
          .slice(0, i)
          .filter((y) => !ARTICLE.test(y.said) && !['like', 'so', 'about', 'etwa'].includes(y.said))
          .map((y) => y.said)
          .join(' '),
      )
    )
      c.paid.add(x.fig.v);
    // "A 5 percent stop", "3R target": the word comes behind its figure.
    const after = near(i, 1);
    if (x.fig && x.fig.is !== 'X' && level === null && is(after, 'stop', 'target') && !used.has(after)) {
      let k = after + 1;
      while (w[k] && !w[k]!.fig && !is(k, 'end', 'and', 'stop', 'target')) k++;
      if (!w[k]?.fig && !w.slice(after + 1, k).some((y) => y.sort === 'entry')) {
        level = w[after]!.sort as 'stop' | 'target';
        named = i - 1;
        use(after);
      }
    }
    const mine = about(i);
    if (is(i, 'entry')) {
      // "2% below entry": where that is counted from, and no level by itself.
      if (mine.some((k) => k < i && can(k, 'under', 'over')) || (w[prev]?.fig && w[prev]!.fig!.is === 'C')) continue;
      put(level ?? 'stop', { is: 'entry' });
      use(i);
      continue;
    }
    if (!x.fig || used.has(i)) continue;
    use(i);
    c.or.set(x.fig.v, x.fig.or);
    const f = x.fig,
      cond =
        mine.some((k) => is(k, 'when') || /^(?:if|wenn|falls|once|when|sobald) /.test(w[k]!.said)) ||
        (mine.some((k) => k < i && is(k, 'out', 'close')) &&
          mine.some((k) => k < i && is(k, 'at')) &&
          mine.some((k) => can(k, 'loss', 'gain'))),
      loud =
        level === 'stop' &&
        /verlustlimit/.test(
          w
            .slice(0, i)
            .map((y) => y.said)
            .join(' '),
        ),
      // "Down 50" is a loss, "down to 50" is a price.
      asked = mine.find((k) => is(k, 'when')),
      ours = (k: number): boolean => level === null || k > named || (asked !== undefined && k > asked),
      loss = mine.filter(
        (k) =>
          ours(k) &&
          // "Stop down, 63": a price.
          !(level === 'stop' && is(k, 'down') && f.is === 'N' && w.slice(k, i).some((y) => y.sort === 'end')) &&
          ((can(k, 'loss') &&
            !(/down|unten|runter/.test(w[k]!.said) && can(near(k, 1), 'to')) &&
            (!is(k, 'out') || level !== null || cond)) ||
            (level === 'stop' && f.is !== 'C' && is(k, 'down') && k > named && k < i && !can(near(k, 1), 'to'))),
      ),
      gain = mine.filter(
        (k) =>
          ours(k) &&
          (can(k, 'gain') || (level === 'target' && f.is !== 'C' && is(k, 'up') && k > named && k < i && !can(near(k, 1), 'to'))),
      ),
      entry = mine.find((k) => is(k, 'entry')),
      stake = mine.find((k) => k > i && can(k, 'margin')),
      by = can(prev, 'to', 'at')
        ? -1
        : can(prev, 'by')
          ? prev
          : can(next, 'by') ||
              ((c.has.has('move') ||
                c.has.has('order') ||
                c.has.has('limit') ||
                (level !== null &&
                  w.filter((y) => y.fig && y.fig.is !== 'X').length === 1 &&
                  !c.has.has('buy') &&
                  !c.sides.some((d) => !d.own))) &&
                is(next, 'up', 'down') &&
                !cond)
            ? next
            : is(prev, 'up', 'down') && (c.has.has('move') || c.has.has('order')) && f.is === 'D' && !cond
              ? prev
              : -1,
      priced =
        can(prev, 'at', 'under', 'over', 'limit') ||
        (w[prev]?.said === 'zu' &&
          prev === i - 1 &&
          !c.has.has('move') &&
          c.markets.length > 0 &&
          (c.sides.some((d) => !d.own) || c.has.has('buy') || c.has.has('sell'))) ||
        (can(prev, 'to') && (c.has.has('move') || c.has.has('order') || c.has.has('limit') || c.size !== null));
    if (
      by >= 0 &&
      (f.is === 'N' || f.is === 'D' || f.is === 'C') &&
      (c.has.has('move') || by === next || is(by, 'up', 'down')) &&
      !stake &&
      !c.has.has('margin') &&
      !c.sides.some((d) => !d.own)
    ) {
      if (c.by) give('moved twice');
      c.by = { v: f.v, unit: f.is === 'C' ? 'percent' : 'price' };
      use(by);
      level = null;
      continue;
    }
    if (
      entry !== undefined &&
      level &&
      (ours(entry) || entry > i) &&
      (f.is === 'C' || f.is === 'D' || f.is === 'N') &&
      !stake &&
      mine.some((k) => can(k, 'under', 'over', 'down', 'up') || can(k, 'of'))
    ) {
      put(level, f.is === 'C' ? { is: 'percent', v: f.v, entry: true } : { is: 'off', v: f.v });
      use(entry);
      mine.forEach((k) => can(k, 'under', 'over', 'down', 'up') && use(k));
      continue;
    }
    // "Stop if I lose 45", "target plus 90 dollars", "20% of what I put in".
    // "Short, bis 2.90, Stopp 3.15": that far, and then out.
    if (
      level === null &&
      (f.is === 'N' || f.is === 'D') &&
      /^(?:bis|until|till)$/.test(w[prev]?.said ?? '') &&
      !c.target &&
      c.sides.some((d) => !d.own) &&
      w.slice(0, i).some((y) => y.fig || y.sort === 'long' || y.sort === 'short')
    ) {
      put('target', { is: 'price', v: f.v, or: f.or });
      use(prev);
      c.has.delete('when');
      continue;
    }
    const amount = f.is === 'D' || f.is === 'N',
      atPrice =
        level === null &&
        can(prev, 'at') &&
        gain.some((k) => k < prev || (f.is === 'D' && (f.v < ONE || /^(?:den|the|my|meinen)$/.test(w[k - 1]?.said ?? '')))) &&
        !loss.length &&
        !c.has.has('when'),
      // "Cut the loss at 43" is where, "cut the loss at 43 dollars" could be how much.
      lossAt = amount && level === null && can(prev, 'at') && loss.some((k) => k < prev) && !gain.length && !loss.some((k) => k > i),
      money =
        amount &&
        !atPrice &&
        !(lossAt && f.is === 'N') &&
        (loss.length > 0 || gain.length > 0 || loud) &&
        (level !== null ||
          cond ||
          (!c.has.has('risk') && (f.is === 'D' || (c.sides.length > 0 && [...loss, ...gain].some((k) => k < i && k >= near(i, -1)))))) &&
        !can(i + 1, 'unit', 'coin');
    if (atPrice && amount) {
      put('target', { is: 'price', v: f.v, or: f.or });
      // "Take the profit": nothing is bought.
      if (/(?:^| )(?:nehm\w*|nimm\w*|take|taking)(?: |$)/.test(w.map((y) => y.said).join(' '))) c.has.delete('buy');
      use(...gain);
      continue;
    }
    if (lossAt && f.is === 'N') {
      put('stop', { is: 'price', v: f.v, or: f.or });
      use(...loss, ...mine.filter((k) => is(k, 'when')));
      continue;
    }
    if (lossAt && f.v >= ONE) c.clash ??= `A price of ${text(f.v)}, or $${text(f.v)} lost?`;
    if (money || ((f.is === 'C' || f.is === 'S') && stake !== undefined && (level !== null || cond))) {
      const what = level ?? (loss.length ? 'stop' : gain.length ? 'target' : give('loss or gain'));
      if (what === 'stop' && gain.length && !loss.length) give('a stop in profit');
      put(what, money ? { is: 'money', v: f.v } : { is: 'margin', v: f.is === 'S' ? f.v * 100n : f.v });
      use(...loss, ...gain, ...mine.filter((k) => is(k, 'when') || is(k, 'bound')));
      if (stake !== undefined && !money) use(stake);
      // "… then close it": what a stop does, and nothing to do now.
      if (cond)
        w.forEach((y, k) => {
          if (
            (k <= i && !mine.includes(k) && !(asked !== undefined && k < asked && !w.some((z) => z !== x && z.fig))) ||
            (y.sort !== 'close' && y.sort !== 'out')
          )
            return;
          use(k);
          c.has.delete(y.sort);
        });
      continue;
    }
    switch (f.is) {
      case 'X': {
        // "Both at 3x" is what they shall have, and not which ones.
        const theirs = w.slice(Math.max(0, i - 3), i).some((y) => y.sort === 'both')
          ? false
          : (!c.has.has('do') && !c.has.has('buy')) ||
              is(near(i, 1, new Set(['fill', 'market', 'it', 'lever', 'goods', 'stock', 'crypto', 'index'])), 'long', 'short', 'trade')
            ? own(i)
            : false;
        for (const n of [prev, next]) if (can(n, 'lever')) use(n);
        // "My 10x BTC long": the one that runs at that.
        if (theirs && !can(prev, 'to', 'lever')) c.runs = f.v;
        else {
          if (c.lever !== null) c.clash ??= 'Which leverage? There are two.';
          c.lever = f.v;
        }
        break;
      }
      case 'R':
        put('target', { is: 'r', v: f.v });
        break;
      case 'T':
        give('a time');
        break;
      case 'F':
        if (level || c.size) give('other money');
        c.size = { is: 'foreign' };
        break;
      case 'S': {
        const m = near(i, 1, new Set(['fill', 'it', 'of']));
        if (c.part !== null || c.size?.is === 'units') give('two parts');
        if (can(i + 1, 'market') && c.has.has('buy') && w.some((y) => y.sort === 'free'))
          c.clash ??= 'A part of one coin, or a part of your free money?';
        if (can(m, 'free', 'account')) {
          size({ is: can(m, 'free') ? 'free' : 'account', v: f.v * 100n });
          use(m);
        } else c.part = f.v;
        break;
      }
      case 'C': {
        const m = near(i, 1, new Set(['fill', 'it', 'of'])),
          // "It drops", "it loses", "der Kurs steigt um": the price does, not the person.
          moves = w.findIndex(
            (y, k) =>
              asked !== undefined &&
              k > asked &&
              k !== i &&
              (is(k, 'down', 'up') || (/^(?:loses?|verliert)$/.test(y.said) && !/^(?:i|ich)$/.test(w[k - 1]?.said ?? ''))),
          ),
          risky = [prev, next].find((n) => can(n, 'risk'));
        if (can(m, 'free') && !level) {
          size({ is: 'free', v: f.v });
          use(m);
        } else if (risky !== undefined && !level) {
          size({ is: 'risk share', v: f.v });
          use(risky);
          if (can(m, 'account')) use(m);
        } else if (can(m, 'account')) {
          size({ is: 'account', v: f.v });
          use(m);
        } else if (level) {
          put(level, { is: 'percent', v: f.v });
          use(...loss, ...gain, ...mine.filter((k) => can(k, 'under', 'over', 'down', 'up', 'bound', 'when')));
        } else if (
          c.part === null &&
          !c.swing &&
          asked !== undefined &&
          (c.has.has('close') || c.has.has('out')) &&
          !c.has.has('buy') &&
          moves >= 0
        ) {
          c.swing = { v: f.v, down: !can(moves, 'up') };
          w.forEach((y, k) => ['when', 'close', 'out', 'it', 'by'].includes(y.sort) && use(k));
          use(moves);
          for (const k of ['when', 'close', 'out'] as const) c.has.delete(k);
        } else if (c.part === null) {
          c.part = f.v / 100n;
          c.pct = true;
        } else give('two parts');
        break;
      }
      default: {
        const m = near(i, 1, new Set(['fill', 'it', 'of'])),
          own1 = near(i, 1, new Set(['fill', 'it', 'of', 'add'])),
          usd = f.is === 'D',
          risky = [prev, next].find((n) => can(n, 'risk')),
          lever = [
            prev,
            i + 1,
            w
              .slice(0, i)
              .findLastIndex(
                (y, k) => can(k, 'lever') && !w.slice(k + 1, i).some((z) => z.fig || z.sort === 'stop' || z.sort === 'target'),
              ),
          ].find((n) => can(n, 'lever')),
          ahead = near(i, 1, new Set(['fill', 'it', 'only']));
        if (
          can(own1, 'margin') ||
          (can(prev, 'by') && c.has.has('margin') && !level) ||
          (usd &&
            !level &&
            c.has.has('margin') &&
            (c.has.has('add') || c.has.has('out')) &&
            !c.has.has('buy') &&
            w.filter((y) => y.fig && y.fig.is !== 'X').length === 1) ||
          (can(prev, 'margin') && !level && !can(prev, 'none'))
        ) {
          size({ is: 'margin', v: f.v });
          use(can(own1, 'margin') ? own1 : prev);
          if (can(prev, 'by')) use(prev);
          break;
        }
        if (risky !== undefined && !level) {
          size({ is: 'risk', v: f.v });
          use(risky, ...mine.filter((k) => is(k, 'bound')));
          break;
        }
        if (!usd && !level && f.or.length) c.or.set(f.v, f.or);
        if (!usd) {
          if (c.markets.length && can(i + 1, 'unit')) {
            if (c.size && (c.has.has('each') || c.count !== null)) c.size = null;
            size({ is: 'units', v: f.v });
            use(i + 1);
            break;
          }
          if (
            (is(ahead, 'trades', 'order') ||
              grouped(ahead) ||
              (is(ahead, 'long', 'short') && (w[ahead]!.said.endsWith('s') || own(ahead)))) &&
            !can(prev, 'at', 'to') &&
            f.v % ONE === ZERO &&
            f.v < 20n * ONE &&
            !level
          ) {
            c.count = f.v;
            c.many = f.v > ONE;
            break;
          }
          if (can(next, 'steps')) {
            c.count = f.v;
            use(next);
            break;
          }
          if (lever !== undefined && !level) {
            if (c.lever !== null) c.clash ??= 'Which leverage? There are two.';
            c.lever = f.v;
            use(lever);
            break;
          }
          if (can(i + 1, 'unit', 'coin')) {
            // "45 LINK in three steps, 15 each."
            if (c.size && (c.has.has('each') || c.count !== null)) c.size = null;
            size({ is: 'units', v: f.v });
            use(i + 1);
            break;
          }
        }
        if (level) {
          put(level, { is: 'price', v: f.v, or: f.or });
          use(...mine.filter((k) => can(k, 'under', 'over')));
          break;
        }
        // "Buy at 59 and 57 with 50 each."
        if (can(next, 'each') && c.prices.length > 0 && !c.size && !priced) {
          size({ is: 'usd', v: f.v });
          break;
        }
        // "Falls to 70 cents" is where the price goes, and no amount.
        if (can(prev, 'to', 'at') && !c.has.has('when') && !c.has.has('move') && !c.has.has('order') && !level) {
          if (is(next, 'up', 'down')) give('a price that is moving');
          if (can(prev, 'to') && is(near(prev, -1), 'up', 'down') && !c.prices.length) {
            c.prices.push(f.v);
            use(near(prev, -1));
            break;
          }
        }
        const waits =
            !c.prices.length &&
            w.slice(0, i).some((y) => y.sort === 'when') &&
            !w.slice(0, i).some((y, k) => y.sort === 'end' && w.slice(0, k).some((z) => z.fig)),
          late = c.prices.length > 0 && (!usd || c.size !== null) && (c.has.has('steps') || c.has.has('each') || is(i - 1, 'end'));
        if ((priced && !can(m, 'worth') && !can(prev, 'worth') && !can(i + 1, 'market')) || late || (waits && !can(i + 1, 'market'))) {
          c.prices.push(f.v);
          break;
        }
        if (!usd && is(i + 1, 'at') && is(i + 2, 'it') && c.size === null) {
          size({ is: 'usd', v: f.v });
          break;
        }
        if (can(m, 'worth')) use(m);
        else if (can(prev, 'worth')) use(prev);
        if (usd || can(m, 'worth') || can(prev, 'worth')) {
          size({ is: 'usd', v: f.v });
          break;
        }
        if (
          /^(?:auf|on|in|into|gegen|against)$/.test(w[i + 1]?.said ?? '') &&
          is(near(i, 1, new Set(['fill', 'it', 'of', 'to', 'up', 'down', 'long', 'short', 'unit', 'stock'])), 'market') &&
          !is(m, 'market')
        )
          size({ is: 'usd', v: f.v });
        else if (is(m, 'market') && is(prev, 'market') && c.size === null && !can(i + 1, 'of')) c.loose.push(f);
        else if (is(m, 'market') && !can(m + 1, 'coin') && can(near(i, 1), 'of'))
          size(
            (w.slice(i + 1, m).some((y) => MINE.test(y.said)) &&
              !(c.sides.some((d) => !d.own) && f.v >= 20n * ONE && /^the$/.test(w[m - 1]!.said))) ||
              f.v < 10n * ONE
              ? { is: 'units', v: f.v }
              : w.slice(i + 1, m).some((y) => /^(?:von|vom)$/.test(y.said))
                ? { is: 'either', v: f.v }
                : { is: 'usd', v: f.v },
          );
        else if (
          is(m, 'market') &&
          w.slice(i + 1, m).some((y) => /^(?:on|in|into|auf|onto|at|bei|drauf|darauf)(?: |$)/.test(y.said)) &&
          (f.v >= 10n * ONE || !can(near(m, 1), 'coin'))
        )
          size({ is: 'usd', v: f.v });
        else if (is(m, 'market'))
          size({
            is:
              can(m + 1, 'coin') || is(near(m, 1), 'unit') || / coins$/i.test(w[m]!.coin?.said ?? '')
                ? 'units'
                : // "Kauf für 50 AVAX": so much money.
                  /^(?:fuer|for)$/.test(w[i - 1]?.said ?? '') && m === i + 1 && c.has.has('buy') && f.v >= 10n * ONE
                  ? 'usd'
                  : 'either',
            v: f.v,
          });
        else if (/^(?:davon|of it)$/.test(w[i + 1]?.said ?? '') || (is(i + 1, 'of') && is(i + 2, 'it'))) size({ is: 'units', v: f.v });
        else c.loose.push(f);
      }
    }
  }
  // "Stop at 213, target 190. Actually no stop.": a stop named again in words of its own, with no figure, says something about the first one.
  for (const k of ['stop', 'target'] as const) {
    const bits: Word[][] = [[]];
    for (const y of w)
      if (y.sort === 'end' || y.sort === 'fix') bits.push([]);
      else bits.at(-1)!.push(y);
    const [with1, bare] = [true, false].map((f) =>
      bits.filter((b) => b.some((y) => y.sort === k) && b.some((y) => !!y.fig || y.sort === 'entry') === f),
    ) as [Word[][], Word[][]];
    if (with1.length && bare.length && !bare.every((b) => b.some((y) => y.sort === 'market'))) give(`${k} said twice`);
  }
  if (level !== null && named >= 0 && (c.sides.some((d) => !d.own) || c.has.has('buy')) && c[level] === null)
    give('a stop without a price');
  const opening =
    c.sides.some((d) => !d.own) || c.has.has('buy') || (c.size !== null && !c.has.has('close') && !c.has.has('sell') && !c.has.has('out'));
  w.forEach((x, i) => {
    if (used.has(i)) return;
    const s = x.sort;
    if (s === 'nostop' && opening) {
      put('stop', { is: 'none' });
      use(i);
      return;
    }
    const g = (GROUPS as readonly Sort[]).find((k) => x.can.has(k));
    if (g && s === g && w[near(i, -1)]?.sort === 'none') {
      c.nots.add(g as Group);
      use(i, near(i, -1));
      return;
    }
    // "Strategy Aktie": what it is, and no choice among theirs.
    if (g === 'stock' && (is(near(i, -1), 'market') || is(near(i, 1), 'market')) && s !== 'unit') {
      use(i);
      return;
    }
    if (g && (s === g || s === 'loss' || s === 'gain')) {
      c.groups.add(g as Group);
      if (PLURAL.test(x.said)) c.many = true;
      use(i);
    }
    if (s === 'both') {
      c.count = 2n * ONE;
      c.many = true;
      use(i);
    }
    if (s === 'coin') {
      if (c.kind === 'trade') give('coin and trade');
      c.kind = 'coin';
      use(i);
    }
    if (
      s === 'unit' &&
      c.part !== null &&
      c.markets.length &&
      /^(?:shares?|aktien?|stock|stocks|units?|stuecke?|contracts?|kontrakte?)$/.test(x.said)
    )
      use(i);
    if (s === 'unit' && !w.slice(Math.max(0, i - 4), i).some((y) => y.fig) && !/^(?:shares?|aktien?)$/.test(x.said)) return;
    if (s === 'unit') {
      if (/^(?:shares?|aktien?)$/.test(x.said) && (!c.markets.length || c.size || c.loose.length)) {
        if (!c.markets.length) c.groups.add('stock');
        if (c.loose.length && !c.paid.has(c.loose[0]!.v)) c.size ??= { is: 'units', v: c.loose.pop()!.v };
        use(i);
      } else if (c.markets.length && c.loose.length === 1 && !c.size && !c.paid.has(c.loose[0]!.v)) {
        c.size = { is: 'units', v: c.loose.pop()!.v };
        use(i);
      }
    }
    if (s === 'free' && !c.size) {
      c.size = { is: 'free', v: (c.part ?? ONE) * 100n };
      c.part = null;
      use(i);
    }
    if (s === 'proceeds' && !c.size) {
      c.size = { is: 'proceeds', v: c.part ?? ONE };
      c.part = null;
      use(i);
    }
    if (s === 'worth' && c.size?.is !== 'units') {
      if (c.size?.is === 'either') c.size = { is: 'usd', v: c.size.v };
      if (c.size) use(i);
    }
    if (s === 'each' && (c.prices.length > 1 || c.rungs.length > 1 || c.many)) use(i);
    if (s === 'steps' && (c.prices.length > 1 || c.rungs.length > 1)) use(i);
    if (VERBS.has(s) || ['all', 'only', 'order', 'limit', 'rest', 'margin', 'lever'].includes(s)) use(i);
    // Which way a level is moved, or a price goes on its way to a figure. Without either it is a side.
    if (s === 'up' || s === 'down') {
      const asked = w.findIndex((y) => y.sort === 'when'),
        price = w.findIndex((y, k) => k > asked && !!y.fig),
        turns =
          !(asked >= 0 && i > asked && (price < 0 || i <= price + 2)) &&
          !c.sides.length &&
          !c.has.has('move') &&
          !c.has.has('flip') &&
          !c.has.has('order') &&
          !c.has.has('alert') &&
          (c.size !== null || c.loose.length > 0 || (!c.has.has('stop') && !c.has.has('target') && !c.has.has('lever'))) &&
          !c.has.has('close') &&
          !c.has.has('out');
      if (!turns) use(i);
      else {
        c.sides.push({ side: s === 'up' ? 'long' : 'short', at: i, own: false });
        use(i);
      }
    }
    if ((s === 'under' || s === 'over') && c.prices.length) use(i);
    if (s === 'by' && c.by) use(i);
  });
  // A condition is there for a price, or it is one nobody can hold.
  w.forEach((x, i) => {
    if (used.has(i)) return;
    const s = x.sort;
    if (s === 'when') use(i);
    if (s === 'none' && c.size?.is === 'usd' && w[near(i, 1)]?.sort === 'end') use(i);
    if (s === 'none' && ['lever', 'limit', 'coin', 'fill'].includes(w[near(i, 1)]?.sort ?? '')) {
      if (w[near(i, 1)]!.sort === 'lever' && c.lever === null) {
        if (c.sides.some((d) => !d.own)) c.lever = ONE;
        else c.kind = 'coin';
      }
      use(i);
    }
  });
  if (c.size?.is === 'either' && /(?:^| )(?:als coins?|as coins?|in coins)(?: |$)/.test(c.said)) c.size = { is: 'units', v: c.size.v };
  if (c.has.has('some') && !c.size && c.part === null && !c.loose.length && !c.rungs.length)
    c.clash ??= c.has.has('halve') ? null : '#some';
  // "It only makes losses, out with it": why, in a closing that has its name.
  if (
    (c.has.has('close') || c.has.has('out')) &&
    c.markets.length === 1 &&
    !c.has.has('when') &&
    !c.has.has('stop') &&
    !c.has.has('target') &&
    !figs.length
  )
    w.forEach((x, i) => ['loss', 'gain', 'win', 'lose'].includes(x.sort) && use(i));
  // Margin taken out goes to what is free.
  if (c.size?.is === 'margin' && !c.sides.some((d) => !d.own)) w.forEach((x, i) => x.can.has('free') && use(i));
  const left = w.filter((x, i) => !used.has(i) && !QUIET.has(x.sort) && x.sort !== 'some');
  if (left.length) give(`left: ${left.map((x) => `${x.said}/${x.sort}`).join(' ')}`);
  if (/(?:^| )(?:only|nur) (?:the |die )?coins(?: |$)/.test(c.said)) c.has.delete('only');
  if (c.kind === null && w.some((x) => x.sort === 'trade' && /trade|posi|perp|future|geschaeft|leveraged/.test(x.said))) c.kind = 'trade';
  // "The whole BTC, trade and coins."
  if (c.kind === 'coin') {
    const t = w.findIndex((x) => x.sort === 'trade' && /trade|posi|perp|future|geschaeft/.test(x.said)),
      k = w.findIndex((x) => x.sort === 'coin');
    if (t >= 0 && k >= 0 && w.slice(Math.min(t, k), Math.max(t, k)).some((x) => x.sort === 'end')) c.two = true;
  }
  if (c.markets.length === 0 && w.some((x) => x.sort === 'trade') && !c.groups.size && !c.sides.length) c.kind ??= 'trade';
  return c;
}

const PLAIN_OIL = /^(?:oil|oel|crude|rohoel)$/i;
interface Ctx {
  /** Written in German, where "2.500" is two thousand five hundred. */
  readonly german?: boolean;
  /** They want it "to hold": where it can be owned, that is the coin. */
  readonly keeps?: boolean;
  readonly s: Mine;
  readonly look: Look;
  readonly all: readonly Market[];
  readonly how: Hows;
}
const baseOf = (id: MarketId): string => id.replace(/^[a-z0-9]+:/, '').replace(/-[A-Z]+$/, '');
/** The market they mean. Several with one name: the one they have something in, then the one everybody calls so. */
function marketOf(x: Ctx, n: Named, kind: 'coin' | 'trade' | null, mine = false): Market | 'which' {
  const fits = n.ms.filter((m) => (kind === 'coin' ? m.kind === 'spot' : m.kind === 'perp'));
  const list = fits.length ? fits : n.ms,
    bases = [...new Set(list.map((m) => m.base))];
  if (bases.length === 1) return list[0]!;
  const held = list.filter((m) => x.s.pos.some((p) => p.market === m.id) || x.s.coins.some((c) => c.market === m.id));
  if (held.length === 1 && mine) return held[0]!;
  const usual = PLAIN_OIL.test(n.said)
    ? list.find((m) => m.base === 'CL')
    : /^spx$/i.test(n.said)
      ? list.find((m) => m.base === 'SP500')
      : undefined;
  return usual && (!held.length || held.includes(usual)) ? usual : 'which';
}
const valueOf = (x: Ctx, p: Pos): Amount => mul(p.size, x.look.mark(p.market) ?? ZERO);
/** Their trades that are all of what was said: "my losing shorts" are the ones that lose and are short. Null: something about them isn't known. */
export function theirs(x: Ctx, c: Clause): Pos[] | null {
  let list = [...x.s.pos];
  for (const g of c.nots) {
    const out = theirs(x, { ...c, nots: new Set(), groups: new Set([g]), sides: [], count: null, runs: null });
    if (!out) return null;
    list = list.filter((p) => !out.includes(p));
  }
  const sides = new Set(c.sides.map((d) => d.side)),
    group = (m: MarketId): string => x.all.find((k) => k.id === m)?.group ?? '';
  if (sides.size > 1 && !c.markets.length && !c.has.has('all')) give('long and short');
  if (sides.size === 1) list = list.filter((p) => (p.dir === 1) === sides.has('long'));
  if (c.runs !== null) list = list.filter((p) => p.lev === c.runs);
  // "My oldest and my newest": two of them, and never the oldest among the newest.
  if (
    (['oldest', 'newest', 'biggest', 'smallest', 'best', 'worst', 'toplever', 'lowlever'] as const).filter((g) => c.groups.has(g)).length >
    1
  )
    give('two at once');
  const by = (of: (p: Pos) => Amount | number | null | undefined, most: boolean): boolean => {
    const got = list.map((p) => [p, of(p)] as const);
    if (got.some(([, v]) => v === null || v === undefined)) return false;
    got.sort(([, a], [, b]) => (a! < b! ? -1 : a! > b! ? 1 : 0));
    if (most) got.reverse();
    const n = c.count === null ? 1 : Number(c.count / ONE),
      edge = got[n - 1]?.[1];
    // Two that are the same: nobody knows which.
    if (got.length > n && got[n]![1] === edge) return false;
    list = got.slice(0, n).map(([p]) => p);
    return true;
  };
  for (const g of ['win', 'lose', 'stock', 'crypto', 'goods', 'index', 'nostop', 'withstop'] as const) {
    if (!c.groups.has(g)) continue;
    if ((g === 'win' || g === 'lose') && list.some((p) => p.profit === undefined)) return null;
    list = list.filter((p) =>
      g === 'win' ? p.profit! > ZERO
      : g === 'lose' ? p.profit! < ZERO
      : g === 'nostop' ? !p.stop
      : g === 'withstop' ? !!p.stop
      : g === 'stock' ? group(p.market) === 'stock'
      : g === 'crypto' ? group(p.market) === 'crypto'
      : g === 'index' ? group(p.market) === 'index'
      : /^(?:metal|commodity)$/.test(group(p.market)),
    ); // prettier-ignore
  }
  for (const [g, of, most] of [
    ['oldest', (p: Pos) => p.since, false],
    ['newest', (p: Pos) => p.since, true],
    ['biggest', (p: Pos) => (c.groups.has('lose') ? -(p.profit ?? ZERO) : c.groups.has('win') ? p.profit : valueOf(x, p)), true],
    ['smallest', (p: Pos) => (c.groups.has('lose') ? -(p.profit ?? ZERO) : c.groups.has('win') ? p.profit : valueOf(x, p)), false],
    ['best', (p: Pos) => p.profit, true],
    ['worst', (p: Pos) => p.profit, false],
    ['toplever', (p: Pos) => p.lev, true],
    ['lowlever', (p: Pos) => p.lev, false],
  ] as const)
    if (c.groups.has(g) && list.length && !by(of, most)) return null;
  return list;
}
const label = (id: MarketId): string => baseOf(id);
/** Which of their trades. A question where it isn't one, or isn't all of a kind. */
function which(x: Ctx, c: Clause, again: (id: MarketId) => string | null): Pos[] | Want {
  if (x.s.unread) give();
  const asks = (list: readonly Pos[], words = 'Which one?'): Want =>
    ask(
      words,
      list.slice(0, 4).flatMap((p) => again(p.market) ?? []),
    );
  let list: Pos[];
  if (c.markets.length) {
    list = [];
    for (const n of c.markets) {
      const m = marketOf(x, n, 'trade', true);
      if (m === 'which') return ask(`Which one: ${[...new Set(n.ms.map((k) => k.base))].slice(0, 3).join(' or ')}?`);
      const p = x.s.pos.find((k) => k.market === m.id || baseOf(k.market) === m.base);
      if (!p) return ask(`You have no open trade in ${m.base}.`);
      list.push(p);
    }
    const named = theirs(x, c);
    // "My ETH short", and theirs is long.
    if (named === null) return asks(list);
    const off = list.find((p) => !named.includes(p));
    if (off && c.runs !== null && off.lev !== c.runs)
      return ask(
        `Your ${label(off.market)} trade runs at ${text(off.lev)}×. Did you mean that one?`,
        [again(off.market) ?? ''].filter(Boolean),
      );
    if (off && (c.sides.length || c.groups.size))
      return ask(
        `Your ${label(off.market)} trade is ${off.dir === 1 ? 'long' : 'short'}. Did you mean that one?`,
        [again(off.market) ?? ''].filter(Boolean),
      );
  } else {
    const got = theirs(x, c);
    if (got === null) return asks(x.s.pos);
    list = got;
    const said = c.groups.size > 0 || c.nots.size > 0 || c.sides.length > 0 || c.runs !== null,
      super1 = [...c.groups].some((g) => ['oldest', 'newest', 'biggest', 'smallest', 'best', 'worst', 'toplever', 'lowlever'].includes(g));
    if (!x.s.pos.length) return ask('You have no open trades.');
    if (!list.length) return ask('No open trade is like that.');
    if (!said && !c.has.has('all') && !c.many) return x.s.pos.length === 1 ? list : asks(list);
    if (c.count !== null && !super1 && BigInt(list.length) * ONE !== c.count)
      return asks(list, `That is ${list.length} of your trades. Which ones?`);
    if (list.length > 1 && !c.many && !c.has.has('all') && !super1) return asks(list);
    if (list.length > 1 && c.has.has('only')) return asks(list);
  }
  if (c.except) {
    const out = which(x, { ...c.except, many: true }, again);
    if (!Array.isArray(out)) return out;
    list = list.filter((p) => !out.includes(p));
    if (!list.length) return ask('Then nothing is left to close.');
  }
  return list;
}

/** The price a level comes to. A string: what is asked instead. */
function priceOf(
  m: Market,
  l: Level,
  what: 'stop' | 'target',
  dir: 1 | -1,
  from: Amount,
  units: Amount | null,
  lev: Amount,
  stop: Amount | null,
  entry: Amount = from,
): Amount | string {
  // prettier-ignore
  const way = (what === 'stop' ? -dir : dir) as 1 | -1,
    off = (d: Amount, start = from): Amount => {
      const at = start + BigInt(way) * d,
        near = toStep(m, at),
        step = parse(m.priceStep(text(at > ZERO ? at : from)));
      // Never further away than was said: what is lost stays at most that much.
      return what === 'stop' && (way === -1 ? near < at : near > at) ? near - BigInt(way) * step : near;
    };
  // A loss that takes half the price away was meant some other way.
  const farOff = (at: Amount): Amount | string =>
    what === 'stop' && (at * 2n < from || at > from * 2n)
      ? `${at > ZERO ? `That would put the stop at ${text(at)}. ` : ''}How much may be lost, or at which price?`
      : at;
  switch (l.is) {
    case 'price': {
      const right = way === 1 ? l.v > from : l.v < from;
      // Half the price away, or twice: that is an amount somebody means, or a slip.
      if (right && (l.v * 2n < from || l.v > from * 2n))
        return `Is ${text(l.v)} the price for the ${what}, or how much you ${what === 'stop' ? 'lose' : 'make'} there?`;
      return right ? l.v : `A ${what} at ${text(l.v)} is on the wrong side of the price (${text(from)}). Where should it go?`;
    }
    case 'percent':
      return off(percent(l.entry ? entry : from, l.v), l.entry ? entry : from);
    case 'off':
      return off(l.v, entry);
    case 'margin':
      return off(div(percent(from, l.v), lev));
    case 'money':
      return units === null || units <= ZERO ? `How much should it be? Then the ${what} can be worked out.` : farOff(off(div(l.v, units)));
    case 'r':
      return stop === null ? 'Where is the stop? The target is measured by it.' : off(mul(from > stop ? from - stop : stop - from, l.v));
    default:
      return give();
  }
}
/** The line and what the strict reader makes of it. `open`: what is still asked. */
function line(x: Ctx, one: string, open?: Asks): Want {
  const said = x.how.strict(one);
  return { is: 'order', line: one, said, ...(open && !said.draft ? { open } : {}) };
}

/** The same clause, with every price read near this market. */
function priced(c: Clause, mark: Amount): Clause {
  const one = (v: Amount): Amount => asPrice(v, c.or.get(v) ?? [], mark),
    level = (l: Level | null): Level | null => (l?.is === 'price' ? { ...l, v: asPrice(l.v, l.or, mark) } : l);
  return {
    ...c,
    prices: c.prices.map(one),
    rungs: c.rungs.map((k) => ({ ...k, at: one(k.at) })),
    stop: level(c.stop),
    target: level(c.target),
  };
}
function opens(x: Ctx, c0: Clause, before: Clause | null, sold: Amount | null): Want[] {
  let c = c0;
  const { s, look } = x,
    n = c.markets[0];
  // "Buy Link and Near for 100."
  if (c.markets.length > 1 && !c.when && !c.rungs.length && (c.size?.is === 'usd' || c.loose.length === 1) && c.markets.length < 6)
    return [ask('That much for each of them, or for all of them together?')];
  if (c.markets.length > 1) give();
  if (c.by) give('moved, in a new one');
  if (c.has.has('double') || c.has.has('halve')) give('double, in a new one');
  // What a new order has no place for: "off", "margin", "that order", "the rest". It means something, so this is no new order.
  const guarded = !!(c.stop || c.target),
    marginal = [c.size, c.stop, c.target].some((k) => k?.is === 'margin' || (k as { is?: string } | null)?.is === 'margin share');
  if ((c.has.has('out') || c.has.has('close')) && !guarded && !c.when) give('out, in a new one');
  if (c.has.has('margin') && !marginal && !c.has.has('risk') && c.size?.is !== 'free' && c.lever === null) give('margin, in a new one');
  if (c.has.has('order') && !c.has.has('buy') && !c.has.has('do') && !c.has.has('add') && !c.prices.length && !c.sides.some((d) => !d.own))
    give('that order, in a new one');
  for (const k of ['cancel', 'flip', 'alert', 'move', 'keep', 'rest'] as const) if (c.has.has(k)) give(`${k}, in a new one`);
  if (
    (c.size?.is === 'units' || c.loose.length === 1) &&
    /(?:^| )(?:bring\w*|top up|top|stock\w*|fill\w*|aufstocken|stock|build|vergroesser\w*|erhoeh\w*|increase|raise|grow|size)(?: |$)/.test(
      c.said,
    ) &&
    /(?:^| )(?:up to|auf|to) N\d/.test(c.said)
  ) {
    const v = text(c.size?.is === 'units' ? c.size.v : c.loose[0]!.v);
    return [ask(`${v} in all, or ${v} more?`)];
  }
  if (
    c.groups.size ||
    c.except ||
    c.has.has('rest') ||
    (c.has.has('only') && !c.size && !c.loose.length) ||
    (c.has.has('all') && !(sold !== null && !c.size) && !['free', 'proceeds', 'account'].includes(c.size?.is ?? ''))
  )
    give('theirs, in a new one');
  if (c.size?.is === 'foreign') return [ask('How much is that in dollars?')];
  if (!n) return [ask('Which market?')];
  // "Sell the coins and put all of it into ETH", "… and add the cash to HYPE", "… and roll that into Nvidia".
  if (
    sold !== null &&
    // "10 % of my free money" is of what they have free, whatever was closed before.
    (c.size === null || (c.size.is === 'free' && c.size.v === HUNDRED)) &&
    !c.loose.length &&
    !c.rungs.length &&
    (c.part === null || /(?:^| )(?:of it|of that|davon|it|that|the cash|of the cash)(?: |$)/.test(c.said)) &&
    (c.size !== null || c.part !== null || c.has.has('all') || /(?:^| )(?:it|that|das|davon|damit)(?: |$)/.test(c.said))
  ) {
    c.size = { is: 'proceeds', v: c.part ?? ONE };
    c.part = null;
  }
  // "My 4x one", where they have none like that: the leverage of the new one.
  if (c.size?.is === 'free' && c.size.v === HUNDRED && !c.has.has('buy') && !c.has.has('do') && !c.has.has('add') && !c.sides.length)
    give('all their money, with no word for it');
  if (c.runs !== null && !s.pos.some((p) => p.lev === c.runs && n.ms.some((m) => m.id === p.market))) c.lever ??= c.runs;
  if (/(?:^| )(?:up or down|down or up|long or short|short or long|(?:hoch|rauf|long) oder (?:runter|short))(?: |$)/.test(c.said))
    return [ask('Up or down?')];
  let side: Side | null = c.sides.at(-1)?.side ?? null;
  if (new Set(c.sides.map((d) => d.side)).size > 1) give();
  const wantsTrade = side !== null || c.lever !== null || n.kind === 'trade',
    wantsCoin = c.kind === 'coin' || n.kind === 'coin';
  if (wantsCoin && (side === 'short' || c.lever !== null))
    return [ask('The coin itself can only be bought, without leverage. The coin, or a trade?')];
  let m = marketOf(x, n, wantsCoin ? 'coin' : wantsTrade ? 'trade' : 'coin', c.has.has('add'));
  if (m === 'which') return [ask(`Which one: ${[...new Set(n.ms.map((k) => k.base))].slice(0, 3).join(' or ')}?`)];
  // "Apple, nothing leveraged": a share can't be owned here, and a trade without leverage is the next thing to it, and what was said.
  if (
    wantsCoin &&
    m.kind !== 'spot' &&
    n.kind !== 'coin' &&
    ((c.has.has('none') && c.has.has('lever') && c.has.has('buy')) ||
      /(?:^| )(?:unleveraged|unlevered|unlevraged|ungehebelt\w*|ohne hebel|hebellos)(?: |$)/.test(c.said))
  )
    return opens(x, { ...c, kind: null, lever: ONE, sides: [{ side: 'long', at: 0, own: false }] }, before, sold);
  if (wantsCoin && m.kind !== 'spot') return [ask(`${m.base} can’t be owned as a coin here. A trade on it instead?`)];
  const perp = x.all.find((k) => k.kind === 'perp' && k.base === (m as Market).base && n.ms.includes(k)),
    pos = s.pos.find((p) => p.market === perp?.id),
    owns = s.coins.some((k) => baseOf(k.market) === (m as Market).base);
  if (c.has.has('margin') && (c.has.has('add') || c.has.has('out')) && side === null && c.lever === null && !pos)
    return [ask(`You have no open trade in ${m.base}.`)];
  // "Add 100 to my SOL": to the trade that is there, the way it goes.
  const adds = c.has.has('add') && !wantsCoin && !!pos && (!owns || side !== null || c.lever !== null || n.kind === 'trade');
  if (c.has.has('add') && !wantsCoin && pos && owns && !adds) return [ask(`Your ${m.base} coins or the trade?`)];
  if (
    adds &&
    side === null &&
    pos.dir === -1 &&
    (c.has.has('buy') ||
      !/(?:^| )(?:to|zu|zum|auf|on) (?:my|our|mein\w*|dem|the)(?: |$)|(?:^| )(?:trade|position|posi)(?: |$)/.test(c.said))
  )
    return [ask(`You are short ${m.base}. More of that short, or buy some?`, [])];
  if (adds) side ??= pos.dir === 1 ? 'long' : 'short';
  if (side === null && c.has.has('sell')) give();
  // A falling price somewhere in it, and no word for what that does here.
  if (side === null && c.has.has('down') && !c.when && !c.prices.length) give('down, and no way');
  // "Take 3 of my Nvidia long down": less of it, and never more.
  if (side === 'long' && c.has.has('down') && !c.has.has('up') && !guarded && !c.when && !c.prices.length) give('down, and long');
  // A stop, leverage, or a market without a coin makes it a trade.
  if (!wantsCoin && perp && (adds || side !== null || c.lever !== null || c.stop || c.target || n.kind === 'trade' || m.kind === 'perp'))
    m = perp;
  // "Put 100 on Apple" is a purchase. With a leverage it is a trade, and that goes one way or the other.
  // So is "Google for two hundred" and "fifty dollars of gold", by somebody without a trade in it: nobody says that of a price they want to see fall.
  const into =
    (/(?:^| )(?:into|in) (?:(?:some|den|die|das) )?M\d/.test(c.said) && !c.stop && !c.target) ||
    (!pos &&
      // "Gold for 150, but only if it falls to 3,550": bought there.
      (c.when ? !c.when.market && c.when.price < (look.mark(m.id) ?? ZERO) : !c.has.has('up') && !c.has.has('down')) &&
      c.part === null &&
      !/M\d+ (?:is|ist|are|was|war|steht|stands|costs?|kostet|trades)(?: |$)/.test(c.said));
  if (
    side === null &&
    !c.has.has('buy') &&
    !wantsCoin &&
    m.kind === 'perp' &&
    !((c.has.has('do') || into) && (c.size || (c.loose.length === 1 && /(?:^| )(?:for|fuer) N\d/.test(c.said))) && c.lever === null)
  )
    return [ask(c.size || c.loose.length || c.rungs.length || c.part !== null ? 'Up or down?' : 'Up or down, and how much?')];
  const go: Side = side ?? 'long',
    dir = go === 'long' ? 1 : -1,
    mark = look.mark(m.id);
  if (mark === null) return give('no price');
  if (!c.when?.market) c = priced(c, mark);
  if (c.clash) return [ask(c.clash === '#some' ? `How much exactly?${mark ? ` ${m.base} is at ${text(mark)} now.` : ''}` : c.clash)];
  // Bare "buy" on the desk is asked about, as in the short form of its line: the future or the coin?
  if (!x.how.owns && x.keeps && !wantsCoin && m.kind === 'spot' && perp) return opens(x, { ...c, kind: 'coin' }, before, sold);
  if (!x.how.owns && !wantsCoin && m.kind === 'spot' && perp && c.size?.is !== 'proceeds') {
    const [trade, coin] = [
      opens(x, { ...c, sides: [{ side: 'long', at: 0, own: false }] }, before, sold),
      opens(x, { ...c, kind: 'coin' }, before, sold),
    ];
    if (coin.some((w) => w.is === 'ask')) return coin;
    const lines = (l: readonly Want[]): string[] => (l.length === 1 && l[0]!.is !== 'ask' ? [l[0]!.line] : []);
    return [ask(`${m.base} futures or ${m.base} the coin?`, [...lines(trade), ...lines(coin)])];
  }
  const [loose, ...more] = c.loose;
  if (more.length) give();
  let size = c.size;
  // "A BNB for 450": one of it at that price, or so much money?
  if (
    size?.is === 'usd' &&
    !loose &&
    !c.prices.length &&
    !c.when &&
    /(?:^| )(?:an?|one|eine?n?|nen) M\d+(?: |$)/.test(c.said) &&
    c.has.has('buy') &&
    size.v * 2n > mark &&
    size.v < mark * 2n
  )
    return [ask(`One ${m.base} at ${text(size.v)}, or $${text(size.v)} of it?`)];
  if (loose) {
    if (size) give();
    c.guess = loose.v % (50n * ONE) === ZERO ? null : loose.v;
    // "0.005 more BTC" counts it: nobody means half a cent.
    size = loose.v < 10n * ONE || (loose.v * 100n) % ONE !== ZERO ? { is: 'units', v: loose.v } : { is: 'usd', v: loose.v };
    // "Buy another 20", "long SOL 12": so many, or dollars?
    // So many that all of their money doesn't pay for it: dollars.
    const dear = s.money !== null && s.money.equity > ZERO && mul(loose.v, mark) > mul(s.money.equity, c.lever ?? pos?.lev ?? ONE);
    if (size.is === 'usd' && (c.has.has('add') || loose.v < 20n * ONE) && !c.paid.has(loose.v) && !dear) {
      const word = go === 'long' && m.kind === 'spot' ? 'buy' : go,
        bare = !c.prices.length && !c.stop && !c.target && !c.when && c.lever === null;
      return [
        ask(
          `${text(loose.v)} ${m.base}, or $${text(loose.v)} of it?`,
          bare ? [`${word} exactly ${text(loose.v)} ${m.id}`, `${word} ${m.id} $${text(loose.v)}`] : [],
        ),
      ];
    }
  }
  if (c.part !== null) {
    if (size) give('a part and an amount');
    if (c.pct && c.has.has('down') && !c.has.has('do') && !c.has.has('buy')) give('a move in percent');
    if (c.pct || c.part > ONE) {
      const free = s.money?.free(m, null, go) ?? null;
      if (free === null || !s.money) return [ask('A percentage of what?')];
      const word = go === 'long' && m.kind === 'spot' ? 'buy' : go,
        tail =
          c.stop || c.target || c.lever !== null || c.prices.length
            ? null
            : (v: Amount): string => `${word} ${m.id} $${text(cents(percent(v, c.part! * 100n)))}`;
      return [
        ask(
          `${text(c.part * 100n)}% of what is free ($${text(cents(percent(free, c.part * 100n)))}), or of everything in the account ($${text(cents(percent(s.money.equity, c.part * 100n)))})?`,
          tail ? [tail(free), tail(s.money.equity)] : [],
        ),
      ];
    }
    // "A half ether."
    size = { is: 'units', v: c.part };
  }
  if ((size?.is === 'units' || size?.is === 'either') && s.money) {
    const n1 = counted(x, c, size.v, mark, div(s.money.equity * 5n, mark), ` ${m.base}`);
    if (typeof n1 !== 'bigint') return [ask(n1.ask)];
    if (n1 !== size.v) size = { is: size.is, v: n1 };
  }
  if (size?.is === 'either' && size.v % (50n * ONE) !== ZERO) c.guess = size.v;
  if (size?.is === 'foreign') return [ask('How much is that in dollars?')];
  // A leverage all of the trade has, and another one than was said.
  if (pos && m.kind === 'perp' && c.lever !== null && c.lever !== pos.lev && (pos.dir === dir || adds))
    return [
      ask(
        `Your ${m.base} trade runs at ${text(pos.lev)}×, and all of it has one leverage. Set all of it to ${text(c.lever)}× first, or add at ${text(pos.lev)}×?`,
        [
          `${m.id} ${text(c.lever)}x`,
          ...opens(x, { ...c, lever: null, size: size?.is === 'margin' ? null : c.size }, before, sold)
            .flatMap((w) => (w.is === 'order' && size?.is !== 'margin' ? [w.line] : []))
            .slice(0, 1),
        ],
      ),
    ];
  const lev = c.lever ?? (pos ? pos.lev : (s.setting(m.id)?.lev ?? null)),
    at = c.when && !c.when.market ? asPrice(c.when.price, c.or.get(c.when.price) ?? [], mark) : null,
    prices = c.prices.length ? c.prices : at !== null ? [at] : [null],
    rows: readonly { size: Size | null; limit: Amount | null }[] = c.rungs.length
      ? c.rungs.map((k) => ({ size: k.size, limit: k.at }))
      : prices.map((limit) => ({ size, limit }));
  if (c.rungs.length && (size || c.prices.length)) give('a ladder and more');
  if (prices.length > 1 && size && size.is !== 'either' && !c.has.has('each') && c.count === null && !c.has.has('steps'))
    return [ask('Is that amount for each of them, or for all together?')];
  if ((c.has.has('limit') || /(?:^| )limit/.test(c.said)) && rows.every((k) => k.limit === null))
    return [ask(`At which price?${mark ? ` ${m.base} is at ${text(mark)} now.` : ''}`)];
  const wants: Want[] = [];
  for (const { size, limit } of rows) {
    // What it is bought or sold at now: a stop in percent is counted from there, as in the short form of the line.
    const now = look.best(m.id),
      from = limit ?? (dir === 1 ? now.ask : now.bid) ?? mark!;
    // A price nobody would write there is an amount that was heard as one.
    if (from * 3n < mark! || from > mark! * 3n) return [ask(`${text(from)} is far from the price of ${m.base}. Which price?`)];
    let usd: Amount | null = null,
      units: Amount | null = null,
      risk: string | null = null,
      share: Amount | null = null;
    const split = prices.length > 1 && c.has.has('steps') && !c.has.has('each') ? BigInt(prices.length) : 1n;
    if (size)
      switch (size.is) {
        case 'usd':
          usd = cents(size.v / split);
          break;
        case 'units':
          units = size.v / split;
          break;
        case 'either': {
          const whole = size.v % ONE === ZERO,
            coins = mul(size.v, from),
            many = s.money ? s.money.free(m, null, go) : null;
          // "Buy 50 SOL": so many of it, or dollars? Nobody who hears it knows. "Buy 0.5 ETH" and "short 2 Tesla" can only be the one.
          if (whole && size.v >= 20n * ONE && size.v % (5n * ONE) === ZERO) {
            // "300 of ETH" from somebody with 12,000 dollars: so many can't be meant.
            if (s.money && s.money.equity > ZERO && coins > s.money.equity * 10n && !/(?:^| )N\d+ M\d/.test(c.said)) {
              usd = cents(size.v / split);
              break;
            }
            return [
              ask(
                `${text(size.v)} ${m.base}, or $${text(size.v)} of it?`,
                // An answer holds everything that was said, or it isn't offered.
                c.stop || c.target || c.when || c.lever !== null
                  ? []
                  : [`exactly ${text(size.v)} ${m.id}`, `${m.id} $${text(size.v)}`].map(
                      (l) => `${go === 'long' && m.kind === 'spot' ? 'buy' : go} ${l}${limit === null ? '' : ` at ${text(limit)}`}`,
                    ),
              ),
            ];
          }
          if (many !== null && m.kind === 'spot' && coins > many)
            return [
              ask(`${text(size.v)} ${m.base} is about $${text(cents(coins))}, more than the $${text(cents(many))} that is free. How much?`),
            ];
          units = size.v / split;
          break;
        }
        case 'margin':
          if (lev === null) return [ask('With how much leverage?')];
          // "200 of my own": how big that gets hangs on a leverage nobody named.
          if (c.lever === null && !pos && m.kind !== 'spot' && lev !== ONE)
            return [ask(`$${text(size.v)} of your own, at which leverage? At ${text(lev)}× that makes $${text(cents(mul(size.v, lev)))}.`)];
          usd = mul(size.v, m.kind === 'spot' ? ONE : lev) / split;
          break;
        case 'free':
          share = size.v / 100n / split;
          break;
        case 'account': {
          if (!s.money) return give('no account');
          const [mine, free] = [percent(s.money.equity, size.v), percent(s.money.free(m, null, go) ?? ZERO, size.v)];
          return [
            ask(`${text(size.v)}% of everything in the account ($${text(cents(mine))}), or of what is free ($${text(cents(free))})?`),
          ];
        }
        case 'risk':
          risk = `$${text(size.v)}`;
          break;
        case 'risk share':
          risk = `${text(size.v)}%`;
          break;
        case 'proceeds':
          if (sold === null)
            return [ask(before ? 'How much of it should go in? What that brings in is only known afterwards.' : 'How much?')];
          usd = cents(mul(sold, size.v) / split);
          break;
      }
    if (share !== null && s.money) {
      const free = s.money.free(m, null, go);
      if (free === null) give();
      usd = cents(mul(free!, share));
    }
    if (m.kind === 'spot' && s.money && (usd !== null || units !== null)) {
      const free = s.money.free(m, null, 'long'),
        cost = usd ?? mul(units!, from);
      if (free !== null && cost > free)
        return [ask(`That is about $${text(cents(cost))}, more than the $${text(cents(free))} that is free. How much?`)];
    }
    const worth = usd ?? (units === null ? null : mul(units, from));
    // Less than a dollar, far more than they have, or the price of the day heard as an amount: nobody means that.
    if (worth !== null && size?.is !== 'free' && size?.is !== 'proceeds' && worth < ONE)
      return [ask(`That is only $${text(cents(worth))}. How much ${m.base}?`)];
    if (usd !== null && s.money && usd > s.money.equity * 50n) return [ask(`Is ${text(usd)} the price, or how much?`)];
    if (c.guess !== null && limit === null && c.guess * 100n > mark! * 88n && c.guess * 100n < mark! * 112n)
      return [ask(`Is ${text(c.guess)} the price, or how much?`)];
    const held = units ?? (usd === null ? null : div(usd, from)),
      stop = c.stop && c.stop.is !== 'none' ? priceOf(m, c.stop, 'stop', dir, from, held, lev ?? ONE, null) : null;
    if (typeof stop === 'string') return [ask(stop)];
    if (c.stop?.is === 'entry' || c.target?.is === 'entry') give();
    const target =
      c.target && c.target.is !== 'none'
        ? c.target.is === 'r'
          ? null
          : priceOf(m, c.target, 'target', dir, from, held, lev ?? ONE, stop)
        : null;
    if (typeof target === 'string') return [ask(target)];
    if ((stop !== null && stop <= ZERO) || (target !== null && target <= ZERO))
      return [ask(`Where should the ${stop !== null && stop <= ZERO ? 'stop' : 'target'} be?`)];
    if (c.target?.is === 'r' && stop === null) return [ask('Where is the stop? The target is measured by it.')];
    if (m.kind === 'spot' && (stop !== null || target !== null)) give();
    const amount = risk ? ` risk ${risk}` : units !== null ? '' : usd !== null ? ` $${text(usd)}` : '',
      word = m.kind === 'spot' ? 'buy' : go,
      told = `${word}${units !== null ? ` exactly ${text(units)}` : ''} ${m.id}${amount}${m.kind === 'perp' && (c.lever !== null || (size?.is === 'margin' && lev !== null)) ? ` ${text(lev!)}x` : ''}${c.stop?.is === 'none' ? ' no stop' : stop !== null ? ` stop ${text(stop)}` : ''}${c.target?.is === 'r' ? ` target ${text(c.target.v)}r` : target !== null ? ` target ${text(target)}` : ''}`,
      // To buy above the price, or to sell below it, waits for the market to get there.
      early = limit !== null && (dir === 1 ? limit > mark! : limit < mark!);
    if (early && c.when) {
      wants.push({ is: 'wait', line: `if ${m.id.toLowerCase()} ${limit! > mark! ? 'rises' : 'falls'} to ${text(limit!)}, ${told}` });
      continue;
    }
    if (early)
      return [
        ask(`${text(limit!)} is ${dir === 1 ? 'above' : 'below'} the price now (${text(mark!)}). Wait until it gets there, or go in now?`, [
          `if ${m.id.toLowerCase()} ${limit! > mark! ? 'rises' : 'falls'} to ${text(limit!)}, ${told}`,
          told,
        ]),
      ];
    if (c.when?.market) {
      // "Ether wieder über 1.650": as the price of Ether is written.
      const w = marketOf(x, c.when.market, 'trade'),
        now = w === 'which' ? null : look.mark(w.id);
      if (w === 'which' || now === null) return give();
      const there = asPrice(c.when.price, c.or.get(c.when.price) ?? [], now);
      wants.push({ is: 'wait', line: `if ${w.id.toLowerCase()} ${there > now ? 'rises' : 'falls'} to ${text(there)}, ${told}` });
      continue;
    }
    wants.push(
      line(x, `${told}${limit !== null ? ` at ${text(limit)}` : ''}`, {
        market: m.id,
        side: go,
        ...(usd !== null
          ? { usd: text(usd) }
          : units !== null
            ? { coins: text(units) }
            : risk
              ? { risk: risk.startsWith('$') ? { usd: risk.slice(1) } : { share: text(size!.is === 'risk share' ? size!.v / 100n : ZERO) } }
              : {}),
        ...(told.includes('x') && lev !== null && / [\d.]+x(?: |$)/.test(told) ? { lever: text(lev) } : {}),
        ...(limit !== null ? { at: text(limit) } : {}),
        ...(c.stop?.is === 'none' ? { stop: 'none' as const } : stop !== null ? { stop: text(stop) } : {}),
        ...(c.target?.is === 'r' ? { target: { r: text(c.target.v) } } : target !== null ? { target: text(target) } : {}),
      }),
    );
  }
  return wants;
}

/** "2.500 XRP": two and a half for somebody who writes English, and two thousand five hundred for somebody who writes German. Where it isn't plain it is asked. */
function counted(x: Ctx, c: Clause, v: Amount, price: Amount, most: Amount, of = ''): Amount | { ask: string } {
  const big = (c.or.get(v) ?? c.loose[0]?.or ?? []).find((k) => k === v * 1000n);
  if (big === undefined) return v;
  const fits = big <= most,
    tiny = mul(v, price) < 20n * ONE;
  if (x.german && fits) return big;
  if (!x.german && !(tiny && fits)) return v;
  if (x.german && !tiny && !fits) return { ask: `${text(v)}${of}, or ${text(big)}?` };
  return { ask: `${text(big)}${of}, or ${text(v)}?` };
}
/** How much of `held` goes: a share, so many of it, or for so many dollars. A string is asked. */
function shareOf(c: Clause, held: Amount, mark: Amount, name: string): string | { ask: string } {
  if (c.clash === '#some') return { ask: `How much of ${name}?` };
  if (c.clash) return { ask: c.clash };
  const size: Size | null = c.size ?? (c.loose[0] ? { is: 'either', v: c.loose[0].v } : null);
  if (c.part !== null && size) give();
  if (c.part !== null) return c.part >= ONE ? '' : `${text(cents(c.part * 100n))}% `;
  if (!size) return '';
  const over = (what: string): { ask: string } => ({ ask: `You have ${text(held)} ${name}, and that is more. ${what}` });
  if (size.is === 'usd') return size.v > mul(held, mark) ? over('How much of it?') : `$${text(size.v)} `;
  if (size.is === 'units') return size.v > held ? over('All of it?') : size.v === held ? '' : `exactly ${text(size.v)} `;
  if (size.is === 'either') {
    const units = size.v <= held,
      usd = size.v <= mul(held, mark) && size.v >= 10n * ONE;
    if (!units) return over('All of it, or how much?');
    // All that is held, to the last bit of it: that is what was counted.
    if (size.v === held) return '';
    if (units && usd && c.loose.length) return { ask: `${text(size.v)} ${name}, or $${text(size.v)} of it?` };
    return size.v === held ? '' : `exactly ${text(size.v)} `;
  }
  if (size.is === 'foreign') return { ask: 'How much is that in dollars?' };
  return give();
}
/** What closing this much of them hands back: the money put in, with what was made or lost, less a thousandth of its value for fees. Null: it isn't known. */
function freed(x: Ctx, list: readonly Pos[], share: Amount): Amount | null {
  let sum = ZERO;
  for (const p of list) {
    if (p.profit === undefined || p.lev <= ZERO) return null;
    sum += (p.iso ?? div(p.cost, p.lev)) + p.profit - valueOf(x, p) / 1000n;
  }
  return sum > ZERO ? cents(mul(sum, share)) : null;
}
/** Words for a part of it. */
const LESS =
  /(?:^| )(?:trim\w*|reduc\w*|reduzier\w*|verkleiner\w*|verringer\w*|shav\w*|cut|chop|bring|bringe|take|get|drop|senk\w*|cut down|cut back|scale back|scale out|scale down|scaling out|prune\w*|par(?:e|ed|ing)|lessen\w*|shrink\w*|lighten\w*|thin out|whittle down|slim down|ease off|ease up|taper\w*|abspecken|abschmelzen|zurueckfahren|zurueckschrauben|schraub zurueck|stutz\w*|kapp\w*|kuerz\w*|slice off|skim\w*|some of|abbau\w*)(?: |$)/;
/** Out of a trade or a coin. `sold`: what coins bring in, for the order after it. */
function closes(x: Ctx, c: Clause): { wants: Want[]; sold: Amount | null } {
  // "When SOL is at 57, half the short goes": out at that price.
  if (c.when && !c.when.market && !c.prices.length) {
    c.prices = [c.when.price];
    c.when = null;
  }
  // "Trim it by $400", "lighten it by four".
  if (c.by && !c.size && c.part === null && !c.prices.length && (c.has.has('out') || c.has.has('close') || c.has.has('sell'))) {
    if (c.by.unit === 'percent') c.part = c.by.v / 100n;
    else if (/(?:^| )by D\d/.test(c.said) || /(?:^| )um D\d/.test(c.said)) c.size = { is: 'usd', v: c.by.v };
    else c.loose.push({ is: 'N', v: c.by.v, or: [] });
    c.by = null;
  }
  if (c.loose.length + (c.size ? 1 : 0) + (c.part === null ? 0 : 1) > 1 || c.when || c.by) give('more figures than uses');
  // "Just off nights, put 200 dollars into Bitcoin": a word for out, and one for in.
  if (
    c.has.has('buy') ||
    (c.size?.is === 'usd' &&
      c.has.has('do') &&
      /(?:^| )(?:into|onto|on|in|auf) (?:the |my )?M\d+/.test(c.said) &&
      !/(?:^| )(?:take|nimm|hol\w*|zieh\w*|trim|reduce)(?: |$)/.test(c.said))
  )
    give('in, and out');
  const { s, look } = x,
    only = (w: Want): { wants: Want[]; sold: null } => ({ wants: [w], sold: null });
  if (s.unread || s.coinsUnread) give();
  // "Cut the SOL trade to ten": what is left, and not what goes.
  const leaves: Size | null = c.size ?? (c.loose[0] ? { is: 'either', v: c.loose[0].v } : null);
  if (
    leaves &&
    c.part === null &&
    !c.prices.length &&
    LESS.test(c.said) &&
    /(?:^| )(?:down to|back to|to|auf|bis auf) (?:only |nur |just )?[ND]\d/.test(c.said)
  ) {
    if ((leaves.is !== 'usd' && leaves.is !== 'units' && leaves.is !== 'either') || c.markets.length > 1) return give('down to what');
    const ids = c.markets[0]?.ms.map((m) => m.id) ?? s.pos.map((p) => p.market),
      // "My SOL long to 15 coins": the trade, counted in coins.
      trade = c.kind === 'trade' || c.sides.length > 0 || c.has.has('trade'),
      trades = c.kind === 'coin' && !trade ? [] : s.pos.filter((p) => ids.includes(p.market)).map((p) => ({ id: p.market, size: p.size })),
      coins = trade ? [] : s.coins.filter((k) => ids.includes(k.market)).map((k) => ({ id: k.market, size: k.amount })),
      held = [...trades, ...coins];
    if (held.length > 1) {
      const name = baseOf(held[0]!.id);
      return only(ask(c.markets.length ? `Your ${name} coins or the ${name} trade?` : 'Which one?'));
    }
    if (held.length === 1) {
      const { id, size } = held[0]!,
        mark = look.mark(id) ?? give(),
        name = baseOf(id);
      // "To ten Solana" counts them, "to 200" could be dollars.
      if (leaves.is === 'either' && !/ N\d M\d/.test(c.said) && leaves.v < size && leaves.v < mul(size, mark) && leaves.v >= 10n * ONE)
        return only(ask(`Down to ${text(leaves.v)} ${name}, or to $${text(leaves.v)} of it?`));
      const step = parse(look.market(id)?.sizeStep ?? '0.00000001'),
        stays = leaves.is === 'usd' ? div(leaves.v, mark) : leaves.v,
        goes = ((size - stays) / step) * step;
      if (goes <= ZERO) return only(ask(`You have ${text(size)} ${name}. How much shall go?`));
      c = { ...c, ...(trade ? { kind: 'trade' as const } : {}), loose: [], size: { is: 'units', v: goes } };
    }
  }
  if (c.lever !== null || c.target || (c.stop && c.stop.is !== 'entry')) give();
  if (c.prices.length > 1 && !c.has.has('each') && c.part === null) return only(ask('How much at each price?'));
  if (
    c.rungs.length &&
    c.kind !== 'coin' &&
    c.markets[0]?.kind !== 'coin' &&
    x.s.pos.some((p) => c.markets[0]?.ms.some((m) => m.id === p.market))
  )
    give('steps out of a trade');
  // "Sell the trade and the coins", with one of each: both of them, and never one without a word.
  if (c.two && !c.markets.length) {
    const [p, k] = [s.pos[0], s.coins[0]];
    if (s.pos.length !== 1 || s.coins.length !== 1 || c.size || c.loose.length || c.prices.length || c.stop || c.part !== null)
      return only(ask('Which trade, and which coins?'));
    return { wants: [line(x, `close ${p!.market}`), line(x, `close ${k!.market}`)], sold: null };
  }
  {
    const said1 = c.size && (c.size.is === 'units' || c.size.is === 'either') ? c.size.v : c.loose[0]?.v,
      ids = c.markets[0]?.ms.map((m) => m.id) ?? s.pos.map((p) => p.market),
      held = [
        ...s.pos.filter((p) => ids.includes(p.market)).map((p) => p.size),
        ...s.coins.filter((k) => ids.includes(k.market)).map((k) => k.amount),
      ],
      most = held.reduce((a, b) => (a > b ? a : b), ZERO),
      n1 = said1 === undefined ? null : counted(x, c, said1, ONE, most, c.markets[0] ? ` ${baseOf(c.markets[0].ms[0]!.id)}` : '');
    if (n1 !== null && typeof n1 !== 'bigint') return only(ask(n1.ask));
    if (n1 !== null && n1 !== said1)
      c = c.size ? { ...c, size: { is: c.size.is as 'units', v: n1 } } : { ...c, loose: [{ ...c.loose[0]!, v: n1, or: [] }] };
  }
  const n = c.markets[0],
    closing =
      /^(?:(?:please|bitte|ok|okay|and|und|then|dann|just|can you|kannst du|now) )*(?:close|exit|schliess\w*)(?: |$)|^M\d+ out$/.test(
        c.said,
      ),
    // "Close my BTC" is the trade: a coin is sold.
    kind0 =
      c.kind ??
      n?.kind ??
      (c.sides.length ||
      c.groups.size ||
      c.has.has('trades') ||
      c.has.has('trade') ||
      (closing &&
        // "Close BTC", typed as short as that, is the trade. "My ETH" can be the coins too, and is asked about.
        !/(?:^| )(?:my|mein\w*|the|den|das|die)(?: |$)/.test(c.said) &&
        s.pos.some((p) => n?.ms.some((m) => m.id === p.market)))
        ? 'trade'
        : null);
  let kind = kind0;
  if (
    n &&
    c.markets.length === 1 &&
    c.part === null &&
    !c.size &&
    !c.loose.length &&
    !c.rungs.length &&
    LESS.test(c.said) &&
    !c.has.has('all') &&
    !c.has.has('close')
  )
    return only(ask(`How much of ${baseOf(n.ms[0]!.id)}?`));
  if (n && c.markets.length === 1) {
    const coin = s.coins.find((k) => n.ms.some((m) => m.id === k.market)),
      pos = s.pos.find((p) => n.ms.some((m) => m.id === p.market)),
      name = baseOf(coin?.market ?? pos?.market ?? n.ms[0]!.id),
      amount = (id: MarketId, held: Amount): ReturnType<typeof shareOf> => shareOf(c, held, look.mark(id) ?? give(), name);
    if (c.two) {
      if (!coin || !pos || c.size || c.loose.length || c.prices.length || c.stop || c.part !== null) give('coin and trade');
      return { wants: [line(x, `close ${pos!.market}`), line(x, `close ${coin!.market}`)], sold: null };
    }
    if (coin && pos && kind === null) {
      const [a, b] = [amount(coin.market, coin.amount), amount(pos.market, pos.size)];
      return only(
        ask(`Your ${name} coins or the ${name} trade?`, [
          ...(typeof a === 'string' ? [`close ${a}${coin.market}`] : []),
          ...(typeof b === 'string' ? [`close ${b}${pos.market}`] : []),
        ]),
      );
    }
    // "Sell all the Link": the coins, where there is no trade in it.
    if (kind === 'trade' && !pos && coin && !c.kind && !n.kind && !c.sides.length && !c.has.has('trade')) kind = null;
    if (kind === 'coin' ? !coin : kind === 'trade' ? !pos : !coin && !pos)
      return only(
        ask(
          kind === 'coin'
            ? `You own no ${name} coins.`
            : c.has.has('sell')
              ? `You have no ${name} to sell. Go short instead?`
              : `You have no open trade in ${name}.`,
        ),
      );
    if (kind === 'coin' || (kind === null && !pos)) {
      const part = amount(coin!.market, coin!.amount),
        mark = look.mark(coin!.market)!;
      if (typeof part !== 'string') return only(ask(part.ask));
      if (c.stop) give();
      if (c.rungs.length) {
        const steps = priced(c, mark).rungs,
          total = steps.reduce((t, k) => t + (k.size.is === 'usd' ? div(k.size.v, k.at) : (k.size as { v: Amount }).v), ZERO);
        if (total > coin!.amount) return only(ask(`You have ${text(coin!.amount)} ${name}, and that is more. How much at each price?`));
        const low = steps.find((k) => k.at < mark);
        if (low) return only(ask(`${text(low.at)} is below the price now. At which price?`));
        return {
          wants: steps.map((k) =>
            line(x, `close ${k.size.is === 'usd' ? '$' : 'exactly '}${text((k.size as { v: Amount }).v)} ${coin!.market} at ${text(k.at)}`),
          ),
          sold: null,
        };
      }
      const near = priced(c, mark).prices,
        limits = near.length ? near : [null],
        wants = limits.map((p): Want =>
          p !== null && p < mark
            ? ask(`${text(p)} is below the price now. Sell ${name} at once instead?`, [`close ${part}${coin!.market}`])
            : line(x, `close ${part}${coin!.market}${p === null ? '' : ` at ${text(p)}`}`),
        ),
        units =
          part === ''
            ? coin!.amount
            : part.startsWith('exactly ')
              ? parse(part.slice(8).trim())
              : part.startsWith('$')
                ? div(parse(part.slice(1).trim()), mark)
                : percent(coin!.amount, parse(part.replace('% ', '')));
      return { wants, sold: c.prices.length ? null : cents((mul(units, mark) * 9990n) / 10000n) };
    }
    if (c.has.has('add')) give();
  } else if (!n && kind === 'coin') {
    if (c.groups.size || c.size || c.loose.length || c.except || !(c.has.has('all') || s.coins.length === 1 || !c.many)) give();
    if (!s.coins.length) return only(ask('You own no coins.'));
    if (s.coins.length > 1 && !c.has.has('all'))
      return only(
        ask(
          'Which coins?',
          s.coins.slice(0, 4).map((k) => `close ${k.market}`),
        ),
      );
    // "Sell the coins at 53k": the price of the one they own, and never forgotten.
    if (c.stop) give('a stop on coins');
    const share = c.part === null ? '' : `${text(cents(c.part * 100n))}% `;
    if (c.prices.length) {
      const [k] = s.coins,
        mark = look.mark(k!.market) ?? give(),
        near = priced(c, mark).prices;
      if (s.coins.length > 1 || near.length !== 1) give('one price for several coins');
      return only(
        near[0]! < mark
          ? ask(`${text(near[0]!)} is below the price now. Sell ${baseOf(k!.market)} at once instead?`, [`close ${share}${k!.market}`])
          : line(x, `close ${share}${k!.market} at ${text(near[0]!)}`),
      );
    }
    return {
      wants: s.coins.map((k) => line(x, `close ${share}${k.market}`)),
      sold:
        c.prices.length || s.coins.some((k) => look.mark(k.market) === null)
          ? null
          : s.coins.reduce((t, k) => t + cents((mul(mul(k.amount, c.part ?? ONE), look.mark(k.market)!) * 9990n) / 10000n), ZERO),
    };
  }
  // "Trim it" is some of it, and nobody said how much.
  if (c.part === null && !c.size && !c.loose.length && LESS.test(c.said) && !c.has.has('all') && !c.has.has('close'))
    return only(ask('How much of it?'));
  const part = c.part !== null && c.part < ONE ? `${text(cents(c.part * 100n))}% ` : '',
    got = which(x, c, (id) => `close ${part}${id}`);
  if (!Array.isArray(got)) return only(got);
  if (got.length === 1) {
    const p = got[0]!,
      amount = shareOf(c, p.size, look.mark(p.market) ?? give(), baseOf(p.market));
    if (typeof amount !== 'string') return only(ask(amount.ask));
    const near = priced(c, look.mark(p.market)!).prices,
      wants = (near.length ? near : [null]).map((at): Want => {
        const mark = look.mark(p.market)!;
        if (at === null) return line(x, `close ${amount}${p.market}${c.stop ? ', stop to entry' : ''}`);
        if ((p.dir === 1) === at > mark) return line(x, `close ${amount}${p.market} at ${text(at)}`);
        // Out on the losing side is a stop, and a stop is for all of it.
        return amount === ''
          ? line(x, `${p.market} stop ${text(at)}`)
          : ask(`${text(at)} is on the losing side. A stop closes the whole trade there. Shall it?`, [`${p.market} stop ${text(at)}`]);
      });
    if (c.stop && c.prices.length) give();
    const units =
      amount === ''
        ? p.size
        : amount.startsWith('exactly ')
          ? parse(amount.slice(8).trim())
          : amount.startsWith('$')
            ? div(parse(amount.slice(1).trim()), look.mark(p.market)!)
            : percent(p.size, parse(amount.replace('% ', '')));
    return { wants, sold: c.prices.length ? null : freed(x, [p], div(units, p.size)) };
  }
  // "All three of them": how many there are.
  if (!c.size && c.loose.length === 1 && c.loose[0]!.v === BigInt(got.length) * ONE) c = { ...c, loose: [] };
  if (c.size?.is === 'units' || c.size?.is === 'either')
    if (!c.loose.length && c.size.v === BigInt(got.length) * ONE && /(?:^| )(?:all|alle|die|the|both|beide\w*) N\d/.test(c.said))
      c = { ...c, size: null };
  if (c.size || c.loose.length) return only(ask('How much of each?'));
  if (c.prices.length || c.stop) give();
  const sold = freed(x, got, c.part ?? ONE);
  if (got.length === s.pos.length) return { wants: [line(x, `close ${part}${part ? 'of ' : ''}everything`)], sold };
  // One step instead of several, where the short form of the line knows it.
  const left = s.pos.filter((p) => !got.includes(p));
  if (c.except && left.length === 1 && part === '' && !c.groups.size && !c.sides.length) {
    const whole = line(x, `close everything except ${left[0]!.market}`);
    if (whole.is === 'order' && whole.said.draft) return { wants: [whole], sold };
  }
  return { wants: got.map((p) => line(x, `close ${part}${p.market}`)), sold };
}

const wayOf = (c: Clause): 1n | -1n | 0n =>
  /(?:^| )(?:raise|raising|bump|increase|heb|hebe|heben|erhoeh\w*|crank|hochziehen)(?: |$)/.test(c.said) || c.has.has('up')
    ? 1n
    : /(?:^| )(?:lower|decrease|senk|senke|senken|runterziehen|reduce)(?: |$)/.test(c.said) || c.has.has('down')
      ? -1n
      : 0n;
/** An order that waits, to another price or another size. Null: these words aren't about one. */
/** "Up 48,000" is where to, "up 3 dollars" how far. */
function whereTo(c: Clause, mark: Amount): Clause {
  if (!c.by || c.by.unit === 'percent' || c.prices.length || c.loose.length) return c;
  const to = asPrice(c.by.v, c.or.get(c.by.v) ?? [], mark);
  return to * 2n > mark && to < mark * 2n && !/(?:^| )(?:by|um)(?: |$)/.test(c.said) ? { ...c, by: null, prices: [to] } : c;
}
function changed(x: Ctx, c0: Clause): Want | null {
  let c = c0;
  const has = (...k: Sort[]): boolean => k.some((y) => c.has.has(y)),
    waits = x.s.orders.filter((o) => o.price && o.id),
    n = c.markets[0],
    pos1 = (c.sides.length > 0 || has('trade')) && x.s.pos.some((p) => n?.ms.some((m) => m.id === p.market));
  if (
    has('margin') ||
    // "Close the short on Ether": the trade.
    (has('close') && !has('order', 'limit')) ||
    // "Add three more to the long" is a new order beside the trade.
    (has('add') && !has('order', 'limit')) ||
    c.markets.length > 1 ||
    c.stop ||
    c.target ||
    c.lever !== null ||
    c.part !== null ||
    c.has.has('stop') ||
    c.has.has('target')
  )
    return null;
  const side =
      has('buy') || c.sides.some((d) => d.side === 'long') ? 'buy' : has('sell') || c.sides.some((d) => d.side === 'short') ? 'sell' : null,
    named = has('order', 'limit') || (n !== undefined && side !== null);
  // "Set a limit order to buy ETH at 1500" is a new one. "Set my LINK buy limit to 6.60", and "the LINK order: 40 coins", are about the one that waits.
  const theirs =
    /^(?:(?:und|and|bitte|please|then|dann) )*(?:den|die|der|the|my|mein\w*) (?:verkauf|kauf|sale|purchase|sell|buy) (?:von|vom|of|ueber|for|fuer) /.test(
      c.said,
    ) ||
    /(?:^| )(?:my|the|den|die|mein\w*) (?:M\d+ )(?:\S+ )?(?:order|orders|limit|auftrag|kaufauftrag|verkaufsauftrag|kauflimit|verkaufslimit|buy|sell|kauf|verkauf|sale)(?: |$)/.test(
      c.said,
    ) ||
    // "The XRP short only from 0.95": there is no such trade, and an order for one waits.
    (/(?:^| )(?:my|the|den|mein\w*) M\d+ (?:short|long)(?: |$)/.test(c.said) &&
      c.prices.length === 1 &&
      !c.size &&
      !x.s.pos.some((p) => n?.ms.some((m) => m.id === p.market)) &&
      waits.some((o) => n?.ms.some((m) => m.id === o.market)));
  if (!named || !(theirs || has('move', 'to', 'up', 'down') || c.by || (has('order', 'limit') && (c.size || c.prices.length)))) return null;
  // "Cut my Solana long to 15": the trade itself.
  if (pos1 && !has('order', 'limit') && LESS.test(c.said) && c.sides.every((d) => d.own)) return null;
  const alters =
    /(?:^| )(?:chang\w*|updat\w*|amend|edit|adjust|aender\w*|make|mach\w*)(?: |$)/.test(c.said) &&
    has('order', 'limit') &&
    !has('buy', 'add');
  if (!theirs && !alters && !has('move') && !c.by && (has('buy', 'sell') || c.sides.some((d) => !d.own) || c.size)) return null;
  if (!theirs && !has('move', 'to') && !c.by && !waits.some((o) => n?.ms.some((m) => m.id === o.market))) return null;
  const mine = waits.filter((o) => (!n || n.ms.some((m) => m.id === o.market)) && (side === null || !o.side || o.side === side));
  if (!mine.length)
    return ask(
      n
        ? `No ${side === null ? '' : `${side === 'buy' ? 'buy' : 'sell'} `}order is waiting in ${baseOf(n.ms[0]!.id)}.`
        : 'No order is waiting.',
    );
  if (mine.length > 1) return ask('Which order?');
  const o = mine[0]!,
    m = x.look.market(o.market) ?? give(),
    mark = x.look.mark(o.market) ?? give(),
    was = parse(o.price!),
    name = baseOf(o.market).toLowerCase();
  c = whereTo(c, mark);
  if (
    c.size &&
    (c.size.is === 'units' || c.size.is === 'either') &&
    o.size &&
    c.size.v === parse(o.size) &&
    (c.prices.length || c.loose.length || c.by)
  )
    c = { ...c, size: null };
  // "Raise the Bitcoin order to 0.04": far from any price, and near to how many it is for.
  const bare = c.prices[0] ?? c.loose[0]?.v;
  if (!c.size && !c.by && c.prices.length + c.loose.length === 1 && o.size && (bare! * 4n < mark || bare! > mark * 4n)) {
    const many = parse(o.size);
    if (bare! < many * 5n && bare! * 5n > many) c = { ...c, prices: [], loose: [], size: { is: 'units', v: bare! } };
  }
  if (c.loose.length + c.prices.length > 1) give('two prices');
  if (c.size) {
    const both = theirs || alters || has('move');
    // "Change the LINK order to 25 coins at 6.75": the one that waits, with both. Never a second one beside it.
    if (both && !has('buy', 'add') && !c.by && c.size.is === 'units' && c.prices.length + c.loose.length === 1) {
      const step = parse(m.sizeStep),
        v = (c.size.v / step) * step,
        at = asPrice((c.prices[0] ?? c.loose[0]?.v)!, c.or.get((c.prices[0] ?? c.loose[0]?.v)!) ?? [], mark);
      if (v <= ZERO) return ask(`That is less than the smallest size of ${m.base}. How much?`);
      if (at * 4n < mark || at > mark * 4n) return ask(`${text(at)} is far from the price of ${m.base}. Which price?`);
      if (o.side && (o.side === 'buy') === at > mark) return ask(`At ${text(at)} it would trade at once. Which price?`);
      return {
        is: 'order',
        line: `move ${name} order to ${text(at)}, ${text(v)} ${m.base}`,
        said: { draft: { do: 'change order', orderId: o.id!, price: text(at), size: text(v) }, parts: [], problems: [], next: [] },
      };
    }
    if (c.prices.length || c.loose.length || c.by || (c.size.is !== 'units' && c.size.is !== 'usd'))
      return both ? give('size and price') : null;
    const step = parse(m.sizeStep),
      v = ((c.size.is === 'units' ? c.size.v : div(c.size.v, was)) / step) * step;
    if (v <= ZERO) return ask(`That is less than the smallest size of ${m.base}. How much?`);
    return {
      is: 'order',
      line: `size ${name} order to ${text(v)}${c.size.is === 'usd' ? ` for $${text(c.size.v)}` : ''}`,
      said: { draft: { do: 'change order', orderId: o.id!, size: text(v) }, parts: [], problems: [], next: [] },
    };
  }
  const said = c.prices[0] ?? c.loose[0]?.v ?? null;
  let to = said === null ? null : asPrice(said, c.or.get(said) ?? [], mark);
  if (c.by) {
    const way = wayOf(c);
    if (way === 0n) return ask('Up or down?');
    to = toStep(m, was + way * (c.by.unit === 'percent' ? percent(was, c.by.v) : c.by.v));
  }
  if (to === null) return ask('To which price?');
  if (to * 4n < mark || to > mark * 4n) return ask(`${text(to)} is far from the price of ${m.base}. Which price?`);
  if (o.side && (o.side === 'buy') === to > mark) return ask(`At ${text(to)} it would trade at once. Which price?`);
  return {
    is: 'order',
    line: `move ${name} order to ${text(to)}`,
    said: { draft: { do: 'change order', orderId: o.id!, price: text(to) }, parts: [], problems: [], next: [] },
  };
}
function guards(x: Ctx, c: Clause): Want[] {
  if (c.clash && !c.clash.startsWith('#')) return [ask(c.clash)];
  const { look } = x,
    got = which(x, c, () => null);
  if (!Array.isArray(got)) return [got.is === 'ask' && got.words === 'Which one?' ? ask('On which trade?') : got];
  if (c.size || c.part !== null || c.lever !== null || c.when || c.loose.length + c.prices.length > (c.stop || c.target || c.by ? 0 : 1))
    give('more figures than uses');
  const what = c.stop || (!c.target && c.has.has('stop')) ? 'stop' : 'target';
  return got.map((p): Want => {
    const m = look.market(p.market) ?? give(),
      mark = look.mark(p.market) ?? give(),
      name = baseOf(p.market),
      entry = p.size > ZERO ? div(p.cost, p.size) : give();
    const levels: string[] = [],
      near = whereTo(priced(c, mark), mark);
    for (const k of ['stop', 'target'] as const) {
      let l = near[k];
      const lone = c.loose[0];
      if (!l && k === what && lone) l = { is: 'price', v: asPrice(lone.v, lone.or, mark), or: [] };
      if (!l && k === 'stop' && !c.target && c.has.has('stop'))
        l = near.prices[0] !== undefined ? { is: 'price', v: near.prices[0], or: [] } : null;
      if (!l && k === 'target' && !c.stop && c.has.has('target'))
        l = near.prices[0] !== undefined ? { is: 'price', v: near.prices[0], or: [] } : null;
      if (!l) continue;
      if (l.is === 'none') levels.push(`no ${k}`);
      else if (l.is === 'entry') levels.push(`${k} entry`);
      else {
        // What is lost or made is counted from where they got in.
        const at = priceOf(m, l, k, p.dir, l.is === 'money' ? entry : mark, p.size, p.lev, p.stop?.price ?? null, entry);
        if (typeof at === 'string') return ask(at);
        if (l.is === 'money' && (k === 'stop') === (p.dir === 1) ? at >= mark : l.is === 'money' && at <= mark)
          return k === 'target'
            ? ask(`${name} has made that much already. Close it now?`, [`close ${p.market}`])
            : ask(`${name} is past that already. Where should the ${k} go?`);
        // Counted from where they got in, it can lie on the other side of the price by now.
        if (l.is === 'percent' && l.entry && ((k === 'stop') === (p.dir === 1) ? at >= mark : at <= mark))
          return ask(`A ${k} at ${text(at)} is on the wrong side of the price of ${name} (${text(mark)}). Where should it go?`);
        levels.push(`${k} ${text(at)}`);
      }
    }
    // "Tighten the stop by 20 and set a target at 1,460": what moves is the one that has no price of its own.
    const moves = !levels.length
      ? what
      : levels.length === 1
        ? levels[0]!.startsWith('stop') || levels[0] === 'no stop'
          ? 'target'
          : 'stop'
        : null;
    if (near.by && !moves) give('a move, and a price for both');
    if (near.by && moves) {
      const what = moves,
        now = p[what]?.price;
      if (!now) return ask(`There is no ${what} on ${name} to move. Where should it go?`);
      const by = near.by.unit === 'percent' ? percent(now, near.by.v) : near.by.v,
        way = /(?:^| )(?:tighten|tighter|nachziehen|closer|enger|naeher|naeher ran)(?: |$)/.test(c.said)
          ? mark > now
            ? 1n
            : -1n
          : /(?:^| )(?:mehr luft|more room|weiter weg|further away|loosen|widen)(?: |$)/.test(c.said)
            ? mark > now
              ? -1n
              : 1n
            : wayOf(c);
      if (way === 0n) return ask(`Up or down with the ${what} of ${name}?`);
      const to = toStep(m, now + way * by);
      if (mark > now !== mark > to || to <= ZERO)
        return ask(`At ${text(to)} it would be past the price. Where should the ${what} of ${name} go?`);
      levels.push(`${what} ${text(to)}`);
    }
    if (!levels.length) return ask(`Where should the ${c.has.has('stop') ? 'stop' : 'target'} of ${name} go?`);
    return line(x, `${p.market} ${levels.join(' ')}`);
  });
}

/** What the words of one part want done. `before`: the part ahead of it, whose deed "and my BTC stop to 48,000" shares. */
function does(x: Ctx, c: Clause, before: Clause | null, sold: Amount | null): { wants: Want[]; sold: Amount | null } {
  const has = (...s: Sort[]): boolean => s.some((k) => c.has.has(k)),
    of = (...wants: Want[]): { wants: Want[]; sold: null } => ({ wants, sold: null }),
    pos = c.markets.length === 1 ? x.s.pos.find((p) => c.markets[0]!.ms.some((m) => m.id === p.market)) : undefined;
  // "Cancel my BTC buy order and my XRP short order": the same is done to that one.
  if (
    before?.has.has('cancel') &&
    has('order') &&
    !has('cancel', 'move', 'do', 'to', 'keep', 'close', 'add') &&
    !c.size &&
    !c.prices.length &&
    !c.loose.length &&
    c.markets.length
  )
    c.has.add('cancel');
  if (c.swing) {
    const p = pos ?? (!c.markets.length && !c.groups.size && x.s.pos.length === 1 ? x.s.pos[0] : undefined);
    if (!p) return of(ask(c.markets.length ? `You have no open trade in ${baseOf(c.markets[0]!.ms[0]!.id)}.` : 'On which trade?'));
    const k = (p.dir === -1) === c.swing.down ? 'target' : 'stop';
    c[k] = { is: 'percent', v: c.swing.v };
    c.has.add(k);
    c.swing = null;
  }
  if (has('when') && !c.when && !c.stop && !c.target && !has('alert') && c.prices.length !== 1) give('a condition without a price');
  if (has('alert')) {
    // "Alert me at 1500 ETH."
    if (c.size && (c.size.is === 'either' || c.size.is === 'usd') && !c.prices.length) {
      c.prices = [c.size.v];
      c.size = null;
    }
    if (c.markets.length !== 1 || c.size || c.lever !== null || c.stop || c.target || c.prices.length + c.loose.length > 1)
      return c.markets.length ? give('an alert and more') : of(ask('For which market?'));
    const m = marketOf(x, c.markets[0]!, 'trade', true);
    if (m === 'which') return of(ask('Which one?'));
    const now = x.look.mark(m.id);
    if (now === null) return give();
    const said = c.prices[0] ?? c.loose[0]?.v,
      at = said === undefined ? undefined : asPrice(said, c.or.get(said) ?? [], now);
    if (at === undefined) return c.part !== null ? give() : of(ask('At which price?'));
    return of({ is: 'tell', line: `tell me when ${m.base.toLowerCase()} ${at > now ? 'rises' : 'falls'} to ${text(at)}` });
  }
  const figured = c.size !== null || c.loose.length > 0 || c.prices.length > 0 || c.part !== null || c.by !== null || c.rungs.length > 0;
  // "The stop on gold, away with it."
  if (has('stop', 'target') && !c.stop && !c.target && has('cancel', 'out', 'close') && !figured && c.lever === null)
    return guardsOff(x, c);
  if (has('cancel') || (has('order') && !figured && (has('close', 'out') || /(?:^| )(?:drop|pull|kill|take|nimm)(?: |$)/.test(c.said)))) {
    // "Cancel the order to buy Bitcoin at 46,500": the price, or the count, is only which one it is.
    const named =
      figured && c.part === null && !c.by && !c.rungs.length && c.prices.length + c.loose.length + (c.size ? 1 : 0) === 1
        ? x.s.orders.filter((o) => {
            const v = c.prices[0] ?? c.loose[0]?.v ?? (c.size as { v?: Amount } | null)?.v ?? ZERO,
              also = [v, ...(c.or.get(v) ?? []), ...(c.loose[0]?.or ?? [])];
            return (
              (o.price !== undefined && !c.size && also.includes(parse(o.price))) ||
              (o.size !== undefined && !c.prices.length && c.size?.is !== 'usd' && also.includes(parse(o.size)))
            );
          })
        : [];
    if (named.length === 1 && (!c.markets.length || c.markets[0]!.ms.some((m) => m.id === named[0]!.market))) {
      c.prices = [];
      c.loose = [];
      c.size = null;
      if (!c.markets.length && x.s.orders.filter((o) => o.market === named[0]!.market).length === 1)
        return of(line(x, `cancel ${named[0]!.market}`));
    }
    if (
      (figured &&
        !named.length &&
        !(
          c.count !== null &&
          BigInt(x.s.orders.length) * ONE === c.count &&
          !c.size &&
          c.part === null &&
          !c.prices.length &&
          !c.loose.length
        )) ||
      c.lever !== null ||
      c.stop ||
      c.target ||
      c.groups.size
    )
      give('cancel and more');
    if (!x.s.orders.length) return x.s.ordersUnread ? give() : of(ask('No order is waiting.'));
    const side =
        has('buy') || c.sides.some((d) => d.side === 'long')
          ? 'buy'
          : has('sell') || c.sides.some((d) => d.side === 'short')
            ? 'sell'
            : null,
      waits = x.s.orders.filter((o) => o.price),
      kept = c.except ? waits.filter((o) => c.except!.markets.some((n) => n.ms.some((m) => m.id === o.market))) : [],
      fits = waits.filter((o) => (side === null || !o.side || o.side === side) && !kept.includes(o)),
      choose = (list: typeof waits): Want =>
        ask(
          'Which order?',
          list.slice(0, 4).map((o) => `cancel ${o.market}`),
        );
    if (!c.markets.length) {
      if (!fits.length) return of(ask('No order like that is waiting.'));
      if (side === null && !kept.length && (has('all') || /(?:^| )\w*(?:orders|bids)(?: |$)/.test(c.said)))
        return of(line(x, 'cancel all'));
      if (fits.length > 1 && !has('all')) return of(choose(fits));
      if (fits.some((o) => waits.some((k) => k.market === o.market && !fits.includes(k)))) return of(choose(waits));
      return of(...[...new Set(fits.map((o) => o.market))].map((id) => line(x, `cancel ${id}`)));
    }
    const out: Want[] = [];
    for (const n of c.markets) {
      const mine = waits.filter((o) => n.ms.some((m) => m.id === o.market)),
        right = mine.filter((o) => side === null || !o.side || o.side === side),
        ids = [...new Set(right.map((o) => o.market))];
      if (!right.length) return of(ask(`No ${side === null || !mine.length ? '' : `${side} `}order is waiting in ${baseOf(n.ms[0]!.id)}.`));
      // A line takes back all that wait in one market.
      if (ids.length > 1 || right.length < mine.length) return of(choose(mine));
      out.push(line(x, `cancel ${ids[0]!}`));
    }
    return of(...out);
  }
  // "Increase my BTC long by $300": more of it, and no order that is moved.
  if (
    c.by &&
    c.by.unit === 'price' &&
    c.sides.length &&
    c.sides.every((d) => d.own) &&
    !has('order', 'limit', 'stop', 'target', 'lever', 'margin') &&
    /(?:^| )(?:increas\w*|erhoeh\w*|vergroesser\w*|aufstock\w*|raise|grow|boost|stock\w*)(?: |$)/.test(c.said)
  ) {
    c.size = { is: 'usd', v: c.by.v };
    c.by = null;
    c.has.add('add');
    c.has.delete('move');
  }
  if (!c.has.has('when')) {
    const to = changed(x, c);
    if (to) return of(to);
  }
  // "Make a gold long out of the short."
  if (
    !has('flip') &&
    c.sides.length === 2 &&
    c.sides[0]!.side !== c.sides[1]!.side &&
    has('do') &&
    /(?:^| )(?:make|mach\w*|turn)(?: |$)/.test(c.said) &&
    /(?:^| )(?:out of|aus|into)(?: |$)/.test(c.said) &&
    c.sides.some((d) => d.own)
  )
    c.has.add('flip');
  if (has('flip')) {
    if (c.size || c.lever !== null || c.stop || c.target || c.prices.length || c.part !== null) give();
    const said = c.sides,
      from = said.length > 1 ? said.slice(0, 1) : said.filter((d) => d.own),
      got = which(x, { ...c, sides: from }, (id) => `flip ${id}`);
    if (!Array.isArray(got)) return of(got);
    const to = said.length ? said.at(-1)! : null;
    if (to && !to.own && got.some((p) => (p.dir === 1) === (to.side === 'long')))
      return of(
        ask(
          `That trade is ${to.side} already. Turn it round?`,
          got.map((p) => `flip ${p.market}`),
        ),
      );
    return of(...got.map((p) => line(x, `flip ${p.market}`)));
  }
  // "Schieß 20 Dollar nach" is money put behind the trade that is there.
  if (c.size?.is === 'usd' && has('add') && !has('buy') && /(?:^| )(?:schiess\w*|nachschiess\w*)(?: |$)/.test(c.said))
    c.size = { is: 'margin', v: c.size.v };
  if (
    c.size?.is === 'margin' &&
    !c.lever &&
    !c.stop &&
    has('add', 'out', 'do', 'close', 'move') &&
    (pos || !c.markets.length) &&
    !has('buy') &&
    (!c.sides.length || has('add', 'out', 'close', 'move') || c.sides.every((d) => d.own))
  ) {
    const got = which(x, c, () => null);
    if (!Array.isArray(got)) return of(got);
    if (got.length !== 1) return of(ask('To which trade?'));
    // Which way the money goes: said, or asked. "Nimm 60 raus", "give 100 back", "slam 50 under it".
    const off =
        !has('add') &&
        (has('out', 'close', 'down', 'free') ||
          /(?:^| )(?:lower|reduce|decrease|senk\w*|verringer\w*|back|zurueck|remove|withdraw|from|aus|vom|von)(?: |$)/.test(c.said)),
      on =
        has('add', 'up') ||
        /(?:^| )(?:put|into|to|in|auf|zu|behind|under|unter|hinter|erhoeh\w*|raise|increase|nach|pack\w*|leg\w*|schieb\w*|slam|shove|toss|throw|chuck|stick|slap|on)(?: |$)/.test(
          c.said,
        ),
      both = [`add $${text(c.size.v)} margin to ${got[0]!.market}`, `remove $${text(c.size.v)} margin from ${got[0]!.market}`];
    if (!off && !on) return of(ask('Put it in, or take it out?', both));
    const p = got[0]!,
      m = x.look.market(p.market),
      free = m && x.s.money ? (x.s.money.cash ?? x.s.money.free(m, null, p.dir === 1 ? 'long' : 'short')) : null,
      mark = x.look.mark(p.market),
      gain = p.profit !== undefined && p.profit > ZERO ? p.profit : ZERO,
      inside = mark === null || p.lev <= ZERO ? null : (p.iso ?? div(mul(p.size, mark), p.lev)) + gain;
    if (!off && free !== null && c.size.v > free)
      return of(ask(`That is more than the $${text(cents(free))} that is free. How much margin should go in?`));
    if (off && inside !== null && c.size.v >= inside)
      return of(ask(`Only about $${text(cents(inside))} is in it. How much margin should come out?`));
    return { wants: [line(x, both[off ? 1 : 0]!)], sold: off ? c.size.v : null };
  }
  // "Close that 20x commodity bet": the leverage says which one, and isn't what it shall have.
  if (c.lever !== null && has('close', 'sell') && !has('move', 'to', 'lever') && !c.sides.some((d) => !d.own)) {
    c.runs ??= c.lever;
    c.lever = null;
  }
  const levers = has('lever') || c.lever !== null,
    lone = !c.markets.length && x.s.pos.length === 1;
  if (
    levers &&
    !c.when &&
    !c.size &&
    !c.loose.length &&
    !has('buy') &&
    !/(?:^| )(?:go|geh|gehe|gehen|going|open|new|neuen?) (?:a |an |nen |einen )?(?:short|long)(?: |$)/.test(c.said) &&
    (has('halve', 'double') ||
      c.part !== null ||
      (c.lever !== null &&
        (has('move', 'to', 'down', 'up', 'out') ||
          lone ||
          // "ETH trade, leverage 6": the trade that is there.
          (has('trade') && !!pos && !c.sides.some((d) => !d.own)) ||
          (has('do') && !c.sides.some((d) => !d.own))))) &&
    !c.prices.length &&
    (pos || lone || c.groups.size || (!c.markets.length && c.sides.some((d) => d.own)))
  ) {
    const got = which(x, c, () => null);
    if (!Array.isArray(got)) return of(got);
    const wants = got.map((p): Want => {
      if (c.lever !== null && (has('double', 'halve') || c.part !== null)) give('two leverages');
      const to = c.lever ?? (has('double') ? p.lev * 2n : mul(p.lev, c.part ?? ONE / 2n));
      return to % ONE === ZERO && to >= ONE
        ? line(x, `${p.market} ${text(to)}x`)
        : ask(`Which leverage for ${baseOf(p.market)}? It is ${text(p.lev)}× now.`);
    });
    // "… to 5x and take the target off": the second half of it isn't lost.
    for (const k of ['stop', 'target'] as const)
      if (has(k) && !c[k]) {
        if (!has('out', 'none', 'cancel')) give(k);
        wants.push(...got.map((p) => (p[k] ? line(x, `${p.market} no ${k}`) : ask(`There is no ${k} on ${baseOf(p.market)}.`))));
      }
    if (c.stop || c.target) wants.push(...guards(x, { ...c, lever: null }));
    return of(...wants);
  }
  // "Double the margin on gold": how much that is hangs on what is in it now.
  if (has('margin') && (has('double') || has('halve')) && !c.size) {
    const got = which(x, c, () => null);
    if (!Array.isArray(got) || got.length !== 1) return of(Array.isArray(got) ? ask('To which trade?') : got);
    return of(
      ask(`How much margin should ${has('double') ? 'go into' : 'come out of'} ${baseOf(got[0]!.market)}? For example “50 dollars”.`),
    );
  }
  if (has('double') && !has('lever')) {
    if (c.size || c.lever !== null || c.stop || c.target || c.prices.length) give();
    const got = which(x, c, () => null);
    if (!Array.isArray(got) || got.length !== 1) return of(Array.isArray(got) ? ask('Which one?') : got);
    const p = got[0]!,
      side: Side = p.dir === 1 ? 'long' : 'short';
    return of(line(x, `${side} exactly ${text(p.size)} ${p.market}`, { market: p.market, side, coins: text(p.size) }));
  }
  // "Take half the HYPE", "take thirty of the ETH": off what is there.
  const takes =
      /(?:^| )(?:take|nimm|nehm)(?: |$)/.test(c.said) &&
      (c.part !== null || /(?:^| )(?:of the|of my|vom|von mein\w*)(?: |$)/.test(c.said)) &&
      !has('buy', 'target', 'add') &&
      (!has('stop') || (c.part !== null && c.stop?.is === 'entry')) &&
      !c.sides.some((d) => !d.own) &&
      (pos !== undefined || x.s.coins.some((k) => c.markets[0]?.ms.some((m) => m.id === k.market))),
    // "Half of the DOGE short down."
    half =
      c.part !== null &&
      has('down') &&
      pos !== undefined &&
      !has('stop', 'target', 'lever', 'buy', 'add', 'when') &&
      (c.sides.every((d) => d.own) ||
        /(?:^| )(?:vom|von|beim|bei|from|of|off) (?:the |my |dem |mein\w* )?M\d+ (?:short|long)(?: |$)/.test(c.said)),
    leaves = has('close', 'sell', 'halve') || takes || half || (has('out') && !has('margin'));
  if (leaves) {
    if (has('halve')) c.part = ONE / 2n;
    if (has('buy') || (has('add') && !has('out'))) give();
    return closes(x, c);
  }
  const guarded = has('stop', 'target'),
    // "Gold short with a target at 3550", with no amount and such a trade there: about that one. "A gold short" is a new one.
    there =
      pos !== undefined &&
      c.size === null &&
      c.lever === null &&
      !c.loose.length &&
      !has('buy', 'add') &&
      c.sides.length > 0 &&
      c.sides.every((d) => (d.side === 'long') === (pos.dir === 1)) &&
      !/^(?:(?:ok|okay|and|und|then|dann|please|bitte|now|yo|hey) )*(?:long|short) (?:auf |on |the )?M\d/.test(c.said) &&
      !/(?:^| )(?:shorten|shorte|longen|longe|shorting|longing|(?:go|geh|gehe|gehen|going) (?:short|long))(?: |$)/.test(c.said) &&
      !/(?:^| )(?:an?|nen|einen?|new|neuen?) (?:\w+ )?(?:M\d+ )?(?:long|short)(?: |$)/.test(c.said),
    opening =
      !there &&
      (c.size !== null || c.sides.some((d) => !d.own) || has('buy') || c.lever !== null || c.loose.length > 1 || c.rungs.length > 0);
  if (
    guarded &&
    !(opening && (c.size !== null || !pos || has('buy') || (!there && c.sides.some((d) => !d.own && !has('move'))))) &&
    !c.prices.some(() => c.stop || c.target)
  )
    return of(...guards(x, c));
  if (before && !opening && c.markets.length === 1 && c.loose.length + c.prices.length === 1 && (before.stop || before.target)) {
    c.has.add(before.stop ? 'stop' : 'target');
    return of(...guards(x, c));
  }
  if (!(opening || has('do', 'add') || c.loose.length)) give();
  return of(...opens(x, c, before, sold));
}
/** "Delete the stop on gold." */
function guardsOff(x: Ctx, c: Clause): { wants: Want[]; sold: null } {
  const got = which(x, c, () => null);
  if (!Array.isArray(got)) return { wants: [got], sold: null };
  const what = c.has.has('stop') ? 'stop' : 'target';
  if ((c.stop && c.stop.is !== 'none') || (c.target && c.target.is !== 'none')) give();
  return {
    wants: got.map((p) => (p[what] ? line(x, `${p.market} no ${what}`) : ask(`There is no ${what} on ${baseOf(p.market)}.`))),
    sold: null,
  };
}

/** Said at the end of a sentence, these take nothing back. */
const TAIL =
  /^(?:sorry\w*|sry|pardon|actually|ne|eigentlich|doch|lieber|doch lieber|lieber doch|rather|besser|well|ach|oder|instead|stattdessen|statt dessen|aehm?|uhm?|um|er|eh|hm|i mean|meine ich|mein ich|ich meine|ich mein|make it|make that)$/;
const SOFT = /^(?:instead|stattdessen|statt dessen|lieber|doch lieber|lieber doch|rather|besser|doch|make it|ach)$/;
/** What was put right: the words before it, with what came after in the place of the same kind of thing. */
function corrected(words: readonly Word[]): Word[] {
  // "… stop 320, forget the stop", "… stop 213. Actually no stop": it goes, with its figure.
  for (const k of ['stop', 'target'] as const) {
    const was = words.findIndex((y) => y.sort === k);
    if (was < 0) continue;
    let end = was;
    while (end < words.length && !words[end]!.fig) end++;
    if (end >= words.length || words.slice(was, end).some((y) => y.sort === 'end' || y.sort === 'market')) continue;
    const bit = (i: number): number => words.findIndex((y, j) => j > i && (y.sort === 'end' || y.sort === 'and' || y.sort === 'fix')),
      at = words.findIndex((y, i) => i > end && (y.sort === k || (k === 'stop' && y.sort === 'nostop')));
    if (at < 0 || words.slice(end, at).some((y) => y.sort === 'market')) continue;
    // Its own words: from the last break before it to the next one.
    let start = at;
    while (start > end + 1 && !['end', 'and'].includes(words[start - 1]!.sort)) start--;
    const stop1 = bit(at) < 0 ? words.length : bit(at),
      own = words.slice(start, stop1);
    if (
      own.some(
        (y) =>
          y.fig ||
          y.sort === 'market' ||
          !(QUIET.has(y.sort) || [k, 'nostop', 'none', 'fix', 'keep', 'out', 'cancel', 'not', 'do'].includes(y.sort)),
      )
    )
      continue;
    if (
      !own.some(
        (y) =>
          ['nostop', 'none', 'cancel', 'out'].includes(y.sort) ||
          /^(?:forget|forget the|vergiss|skip|skip the|scratch|leave out|leave off|drop|drop the|actually no|doch kein\w*|kein\w*|no)$/.test(
            y.said,
          ),
      )
    )
      continue;
    // The word that puts it right goes along, and what joined the price that went.
    while (start > end + 1 && ['end', 'and', 'fix'].includes(words[start - 1]!.sort)) start--;
    return corrected([...words.slice(0, was), ...words.slice(end + 1, start), ...words.slice(stop1)]);
  }
  const w = [...words],
    real = (x: Word): boolean => !QUIET.has(x.sort) && x.sort !== 'fix';
  // "… short, also long mein ich": the word that puts it right stands behind it.
  for (let i = 1; i < w.length; i++) {
    if (
      !/^(?:mein ich|meine ich|ich mein|ich meine|i mean|i meant|meinte ich|ich meinte)$/.test(w[i]!.said) ||
      (w[i + 1] && w[i + 1]!.sort !== 'end')
    )
      continue;
    let k = i - 1;
    while (k >= 0 && !['and', 'end', 'fix'].includes(w[k]!.sort)) k--;
    if (k > 0 && w.slice(k + 1, i).some(real) && w.slice(0, k).some(real)) w.splice(k, i - k + 1, w[i]!, ...w.slice(k + 1, i));
  }
  for (let i = w.length - 1; i >= 0; i--) {
    if (w[i]!.sort !== 'fix') continue;
    const next = w[i + 1];
    // "No stop", "kein Ziel": no change of mind.
    if (/^(?:no|kein\w*)$/.test(w[i]!.said) && next && ['stop', 'target', 'lever', 'limit'].includes(next.sort)) {
      w[i] = { ...w[i]!, sort: 'none', can: new Set(['none']) };
      continue;
    }
    // "The SOL sale at 75, make it 72."
    if (
      /^(?:make it|make that)$/.test(w[i]!.said) &&
      w.slice(0, i).some((x) => x.sort === 'order' || x.sort === 'sell' || x.sort === 'buy') &&
      !w.slice(0, i).some((x) => VERBS.has(x.sort) && x.sort !== 'sell' && x.sort !== 'buy') &&
      MINE.test(w.find((x) => x.sort !== 'end')!.said) &&
      next?.fig
    ) {
      const was = w.findLastIndex((x, k) => k < i && !!x.fig);
      w.splice(i, 1, { sort: 'move', can: new Set(['move']), said: 'move' }, { sort: 'to', can: new Set(['to']), said: 'to' });
      if (w[i - 1]!.sort === 'end') w.splice(i - 1, 1);
      if (was >= 0) w.splice(was - (w[was - 1]?.sort === 'at' ? 1 : 0), w[was - 1]?.sort === 'at' ? 2 : 1);
      return corrected(w);
    }
    // "At 850, actually go in now."
    if (
      w.slice(0, i).some((x, k, l) => !!x.fig && l[k - 1]?.sort === 'at' && !['stop', 'target'].includes(l[k - 2]?.sort ?? '')) &&
      !w.slice(i + 1).some(real) &&
      w.slice(i + 1).some((x) => /^(?:now|right now|jetzt|jetzt gleich|sofort|at market|zum marktpreis)$/.test(x.said))
    )
      throw new Asked(ask('Now, or at that price?'));
    // "Close it … scratch that": it was taken back, and nothing came in its place.
    if (w.slice(0, i).some(real) && !w.slice(i + 1).some(real) && !TAIL.test(w[i]!.said))
      throw new Asked(
        /(?:^| )(?:wait|warte|moment|hold|sekunde|sec|second|minute)(?: |$)/.test(w[i]!.said)
          ? ask('Taken back. What should it be instead?')
          : null,
      );
    if (!w.slice(0, i).some(real) || !w.slice(i + 1).some(real) || (SOFT.test(w[i]!.said) && ['and', 'do'].includes(w[i - 1]?.sort ?? '')))
      w[i] = { ...w[i]!, sort: 'fill', can: new Set(['fill']) };
  }
  const last = w.findLastIndex((x) => x.sort === 'fix');
  if (last < 0) return w;
  const has = (l: readonly Word[], ...k: Sort[]): boolean => l.some((x) => k.includes(x.sort));
  let b = w.slice(last + 1),
    a = corrected(w.slice(0, w.findLastIndex((x, i) => i < last && !['fix', 'end', 'and', 'fill'].includes(x.sort)) + 1)).filter(
      (x) => x.sort !== 'fix',
    );
  // "Make it Ether, and get me out if it drops 3%": what comes behind the change is said for the first time.
  const cutAt = b.findIndex(
    (x, i) =>
      i > 0 &&
      (x.sort === 'and' || x.sort === 'end') &&
      b.slice(0, i).some(real) &&
      has(b.slice(i + 1), 'close', 'out', 'stop', 'target') &&
      b.slice(i + 1).some((y) => y.fig || y.sort === 'entry'),
  );
  if (
    cutAt > 0 &&
    !b.slice(0, cutAt).some((x) => VERBS.has(x.sort) || x.sort === 'long' || x.sort === 'short') &&
    !has(b.slice(cutAt + 1), 'market', 'fix')
  ) {
    let to = cutAt;
    while (b[to] && ['and', 'end', 'fill'].includes(b[to]!.sort)) to++;
    return [...corrected([...w.slice(0, last + 1), ...b.slice(0, cutAt)]), AND, ...b.slice(to)];
  }
  // "For 50, no, rather twice that": the double of what isn't said.
  if (
    b.some((x) => /^(?:doppelt\w*|double|twice|the double|das doppelte|zweifach\w*|triple|dreifach\w*|half|haelfte)$/.test(x.said)) &&
    !b.some((x) => x.fig && x.fig.is !== 'S') &&
    !has(b, 'lever', 'market')
  )
    throw new Asked(ask('How much should it be now?'));
  // "Nehmen Sie dafür doch lieber Bitcoin": what stands before the change says nothing by itself.
  const cut = a.findLastIndex((x) => x.sort === 'end' || x.sort === 'and');
  if (cut > 0 && a.slice(cut).every((x) => ['do', 'proceeds', 'it', 'fill', 'end', 'and', 'to'].includes(x.sort))) a = a.slice(0, cut);
  // "Don't cancel it, just move it": the first of the two is taken back once more.
  const no = b.findIndex((x, i) => x.sort === 'not' && !!b[i + 1] && VERBS.has(b[i + 1]!.sort));
  if (no >= 0) b = b.filter((_x, i) => i !== no && i !== no + 1);
  // "All the shorts, well, not the SOL."
  if (
    b[0]?.sort === 'keep' &&
    has(b, 'market') &&
    has(a, 'all', 'short', 'long', 'trades') &&
    !b.some((x, i) => i > 0 && VERBS.has(x.sort))
  )
    return [...a, { sort: 'except', can: new Set(['except']), said: 'except' }, ...b.slice(1, b.findIndex((x) => x.sort === 'market') + 1)];
  // "At 46,000 for 300, no, for 350 dollars Bitcoin", "risk 50, no, 30, long on LINK": what was said before the change isn't dropped without a word.
  const was = parts(a).at(-1) ?? [],
    whole =
      has(b, 'market') &&
      (!has(was, 'market') ||
        was.find((x) => x.sort === 'market')!.coin!.ms[0]!.base === b.find((x) => x.sort === 'market')!.coin!.ms[0]!.base);
  if (whole) {
    const i = was.findIndex(
      (x, k) => !!x.fig && x.fig.is !== 'X' && was[k - 1]?.sort === 'at' && !['stop', 'target'].includes(was[k - 2]?.sort ?? ''),
    );
    if (i >= 0 && !b.some((x, k) => !!x.fig && b[k - 1]?.sort === 'at') && !has(b, 'move', 'close', 'cancel', 'out'))
      b = [...b, was[i - 1]!, was[i]!];
    if (
      has(was, 'risk') &&
      !has(b, 'risk') &&
      b.some((x) => x.fig?.is === 'N' || x.fig?.is === 'D') &&
      !has(b, 'move', 'close', 'cancel', 'out')
    )
      throw new Asked(ask('Is that what you risk, or what goes in?'));
  }
  const deeds = parts(a),
    front = deeds.slice(0, -1).flatMap((p) => [...p, AND]);
  // "… actually leave out Apple", "nee, nur Nvidia": some of them go.
  if (
    !b.some((x) => real(x) && x.sort !== 'do') &&
    b.some((x) => /^(?:now|right now|jetzt|jetzt gleich|sofort|at market|zum marktpreis)$/.test(x.said)) &&
    (deeds.at(-1) ?? []).some((x, i, l) => !!x.fig && l[i - 1]?.sort === 'at')
  )
    throw new Asked(ask('Now, or at that price?'));
  // "At 3700, actually at the current price, stop at 3800."
  if (
    b.some((x) => /^at (?:the )?(?:current|market) price$|^at market$|^zum (?:aktuellen |jetzigen |markt)(?:preis|kurs)$/.test(x.said)) &&
    (deeds.at(-1) ?? []).some((x, i, l) => !!x.fig && l[i - 1]?.sort === 'at')
  )
    throw new Asked(ask('Now, or at that price?'));
  if (
    b.some((x) => /^(?:now|right now|jetzt|jetzt gleich|sofort)$/.test(x.said)) &&
    !b.some((x) => x.fig) &&
    (deeds.at(-1) ?? []).some(
      (x, i, l) => (!!x.fig && l[i - 1]?.sort === 'at' && !['stop', 'target'].includes(l[i - 2]?.sort ?? '')) || x.sort === 'when',
    )
  )
    throw new Asked(ask('Now, or at that price?'));
  // "Tesla 200 and Nvidia 200, no, 100 for Tesla": the one that is named.
  const lone = b.filter((x) => x.sort === 'market'),
    mine1 =
      lone.length === 1 && deeds.length > 1
        ? deeds.flatMap((p, i) => (p.some((x) => x.sort === 'market' && x.coin!.ms[0]!.base === lone[0]!.coin!.ms[0]!.base) ? [i] : []))
        : [];
  if (
    mine1.length === 1 &&
    mine1[0]! < deeds.length - 1 &&
    deeds.every((p) => p.some((x) => ['long', 'short', 'buy'].includes(x.sort))) &&
    !a.some((x) => x.sort === 'proceeds') &&
    deeds.every((p) => p.filter((x) => x.sort === 'market').length === 1) &&
    b.some((x) => x.fig) &&
    !b.some((x) => VERBS.has(x.sort))
  )
    return corrected([
      ...deeds.filter((_p, i) => i !== mine1[0]).flatMap((p) => [...p, AND]),
      ...deeds[mine1[0]!]!,
      word('fix', 'no'),
      ...b,
    ]);
  const names = b.filter((x) => x.sort === 'market').map((x) => x.coin!.ms[0]!.base),
    bare = b.every(
      (x) => ['market', 'only', 'out', 'keep', 'cancel', 'none', 'not', 'close', 'except'].includes(x.sort) || QUIET.has(x.sort),
    ),
    list = deeds.flatMap((p) =>
      p.filter((x) => x.sort === 'market').length === 1 ? [p.find((x) => x.sort === 'market')!.coin!.ms[0]!.base] : [null],
    );
  // "Long Nvidia and short Apple, sorry, the other way round, short Nvidia and long Apple."
  if (new Set(names).size > 1 && names.every((k) => list.includes(k))) throw new Asked(ask('Changed. Which way for each of them?'));
  if (
    names.length &&
    bare &&
    deeds.length > 1 &&
    b.some((x) => ['only', 'out', 'keep', 'cancel', 'none', 'not', 'close', 'except'].includes(x.sort))
  ) {
    if (list.includes(null) || !names.every((k) => list.includes(k))) give('which of them');
    const only = has(b, 'only'),
      stay = deeds.filter((_p, i) => names.includes(list[i]!) === only);
    if (!stay.length) throw new Asked(ask('Then nothing is left. What should it be instead?'));
    // What the first one said for all of them goes with those that stay.
    const deed = (p: readonly Word[]): Word[] => p.filter((x) => VERBS.has(x.sort) || x.sort === 'long' || x.sort === 'short'),
      lead = deed(deeds[0]!);
    if (!deed(stay[0]!).length) stay[0] = [...lead, ...stay[0]!];
    return stay.flatMap((p, i) => (i ? [AND, ...p] : [...p]));
  }
  // A whole wish of its own takes the place of the last one.
  // "Risk 50 short, no, long on LINK, stop 7.40": an amount said before still holds where the new one has none.
  const starts = (l: readonly Word[]): boolean =>
      has(l, 'long', 'short', 'buy') && !has(l, 'close', 'cancel', 'sell', 'out', 'flip', 'move', 'keep', 'alert'),
    worth = (l: readonly Word[]): boolean =>
      l.some(
        (x, i) =>
          !!x.fig &&
          ['D', 'N', 'C', 'S'].includes(x.fig.is) &&
          !l
            .slice(Math.max(0, i - 3), i)
            .some((y, k, q) => ['stop', 'target', 'at', 'lever'].includes(y.sort) && !q.slice(k + 1).some((z) => z.fig)),
      ),
    keeps =
      starts(b) && worth(deeds.at(-1) ?? []) && !has(deeds.at(-1) ?? [], 'close', 'cancel', 'sell', 'out', 'flip', 'move') && !worth(b);
  // "Close my oldest trade, no, close my newest": one word that chooses, for another.
  const chosen =
    b.some((x) => (GROUPS as readonly Sort[]).includes(x.sort)) &&
    (deeds.at(-1) ?? []).some((x) => (GROUPS as readonly Sort[]).includes(x.sort)) &&
    !b.some((x) => x.fig);
  if (
    !keeps &&
    (has(b, 'market') || chosen) &&
    b.some((x) => (VERBS.has(x.sort) && x.sort !== 'keep') || x.sort === 'long' || x.sort === 'short')
  ) {
    // "All orders off … no, that order I still need": which of what went before is taken back isn't said.
    if (
      deeds.length > 1 &&
      parts(b).some((p) => has(p, 'keep') && has(p, 'order', 'trade', 'trades', 'stop', 'target', 'coin') && !has(p, 'market'))
    )
      throw new Asked(ask('What should stay, and what should go?'));
    const own = parts(b).filter((p, i, all) => {
      // "Let that run", about what was just taken back. "The DOGE, close the DOGE": said twice.
      if (has(p, 'keep') && !has(p, 'market')) return false;
      const said = p.find((x) => x.sort === 'market')?.coin?.ms[0]?.base;
      return (
        p.some((x) => VERBS.has(x.sort) || x.sort === 'long' || x.sort === 'short' || x.fig) ||
        !all.some((q, k) => k > i && q.some((x) => x.coin?.ms[0]?.base === said))
      );
    });
    // "Short US oil, 5 barrels, no, take Brent, 5 barrels": the deed stays the one before.
    const deed = own.some((p) => p.some((x) => (VERBS.has(x.sort) && x.sort !== 'keep') || x.sort === 'long' || x.sort === 'short'));
    if (deed) return [...front, ...own.flatMap((p, i) => (i ? [AND, ...p] : p))];
  }
  // Two orders before it, and it fits both: nobody knows which one is meant.
  const same = (p: readonly Word[]): boolean =>
    b.filter(real).every((x) => p.some((y) => (x.fig ? !!y.fig && (y.fig.is === x.fig.is || x.fig.is === 'N') : y.sort === x.sort)));
  if (deeds.length > 1 && deeds.filter(same).length > 1 && !(lone.length === 1 && mine1.length === 1 && mine1[0] === deeds.length - 1))
    throw new Asked(ask('Which of the two should that change?'));
  const role = (l: readonly Word[], i: number): string => {
    if (l[i]!.fig!.is === 'X') return 'lever';
    for (const k of [i + 1, i - 1, i - 2, i - 3]) {
      const y = l[k];
      if (!y || (k < i && l.slice(k, i).some((z) => z.fig || z.sort === 'end'))) continue;
      if (y.said === 'zu' && k < i) return 'at';
      // "With a stop at 435" is a stop.
      if (y.sort === 'at' && k < i) {
        const what = l.slice(Math.max(0, k - 3), k).findLast((z) => z.fig || z.sort === 'end' || z.sort === 'stop' || z.sort === 'target');
        if (what?.sort === 'stop' || what?.sort === 'target') return what.sort;
      }
      if (['stop', 'target', 'margin', 'risk', 'lever', 'at'].includes(y.sort) && !(k > i && y.sort !== 'margin' && y.sort !== 'lever'))
        return y.sort;
    }
    return '';
  };
  b = b.map((x, i) =>
    x.fig?.is === 'N' && b[i + 1]?.sort === 'market' && (x.fig.v < 20n * ONE || x.fig.v % (5n * ONE) !== ZERO)
      ? { ...x, counts: true as const }
      : x,
  );
  let out = [...(deeds.at(-1) ?? [])];
  // "5x, scratch the five, go 3x": the five is the one that goes.
  b = b.filter(
    (x, i) =>
      !(
        x.fig?.is === 'N' &&
        /^(?:the|die|den|das)$/.test(b[i - 1]?.said ?? '') &&
        b.some((y) => y !== x && y.fig) &&
        out.some((y) => y.fig?.v === x.fig!.v)
      ),
  );
  // "Get rid of the stop, I meant the target. The stop stays."
  const level = (l: readonly Word[]): Sort[] => ['stop' as const, 'target' as const].filter((k) => l.some((x) => x.sort === k));
  if (
    !b.some((x) => x.fig) &&
    !out.some((x) => x.fig) &&
    level(out).length &&
    level(b).length &&
    has(out, 'out', 'close', 'cancel', 'none')
  ) {
    if (level(b).length > 1 && !has(b, 'keep')) throw new Asked(ask('Which one should go, the stop or the target?'));
    const now = b.find((x) => x.sort === 'stop' || x.sort === 'target')!;
    return [...front, ...out.map((x) => (x.sort === 'stop' || x.sort === 'target' ? now : x))];
  }
  // "Take the stop off, no, set it to 1630."
  if (has(out, 'stop', 'target') && !out.some((x) => x.fig) && has(b, 'do') && b.some((x) => x.fig))
    out = out.filter((x) => x.sort !== 'out' && x.sort !== 'cancel' && x.sort !== 'close');
  const new1 = new Set<Word>(),
    verbs = b.filter((x) => VERBS.has(x.sort) && x.sort !== 'keep');
  if (verbs.length) out = out.filter((x) => !VERBS.has(x.sort));
  // "All of it", "only three of them".
  if (has(b, 'all')) out = out.filter((x) => x.fig?.is !== 'S' && x.fig?.is !== 'C');
  if (has(b, 'only') || b.some((x) => x.fig)) out = out.filter((x) => x.sort !== 'all');
  if (b.some((x) => x.sort === 'coin' || /^(?:trade|position)$/.test(x.said)))
    out = out.filter((x) => x.sort !== 'coin' && x.sort !== 'trade');
  b.forEach((x, i) => {
    if (!real(x)) return;
    const sides: Sort[] = out.some((y) => y.sort === 'when' || y.sort === 'move' || y.sort === 'stop' || y.sort === 'target')
      ? ['long', 'short']
      : ['long', 'short', 'up', 'down'];
    let at = -1;
    if (x.fig) {
      const mine = role(b, i),
        open = out.flatMap((y, k) => (y.fig && !new1.has(y) ? [k] : [])),
        near1 = (k: number): number => {
          const [p, q] = [Number(out[k]!.fig!.v / 1000000n), Number(x.fig!.v / 1000000n)];
          const far = (u: number): number => (p && u ? Math.max(p / u, u / p) : Infinity);
          // "At 55 cents, no, 52."
          return out[k]!.fig!.is === 'D' && out[k]!.fig!.v < ONE && x.fig!.is === 'N' ? Math.min(far(q), far(q / 100)) : far(q);
        },
        alike = open.filter((k) =>
          mine
            ? role(out, k) === mine
            : out[k]!.fig!.is === x.fig!.is ||
              (x.fig!.is === 'N' && out[k]!.fig!.is !== 'X') ||
              (x.fig!.is === 'D' && out[k]!.fig!.is === 'N' && !role(out, k)),
        );
      // "A stop at 135 on Nvidia, no, at 137": the "at" is the one of the stop.
      if (!alike.length && mine === 'at')
        alike.push(...open.filter((k) => ['stop', 'target'].includes(role(out, k)) && out[k - 1]?.sort === 'at'));
      if (alike.length === 1 || (mine && alike.length)) at = alike.at(-1)!;
      else if (alike.length) {
        const by = [...alike].sort((p, q) => near1(p) - near1(q));
        if (near1(by[0]!) * 4 > near1(by[1]!)) throw new Asked(ask(`What should be ${text(x.fig.v)}?`));
        at = by[0]!;
      }
    } else if (sides.includes(x.sort)) at = out.findLastIndex((y) => sides.includes(y.sort));
    else if (x.sort === 'market') {
      at = out.findLastIndex((y) => y.sort === 'market');
      if (out.filter((y) => y.sort === 'market').length > 1) give('which name');
    }
    if (at >= 0) {
      // "At 4 cents, no, at four and a half": cents too.
      const was = out[at]!.fig,
        cent = was?.is === 'D' && was.v < ONE && x.fig?.is === 'N' && x.fig.v >= ONE ? { ...x.fig, v: x.fig.v / 100n } : x.fig;
      out[at] =
        x.counts && b[i + 1]?.sort === 'market'
          ? x
          : cent && cent.is === 'N' && was!.is !== 'N'
            ? { ...out[at]!, fig: { ...cent, is: was!.is } }
            : x;
      new1.add(out[at]!);
    } else if (x.fig || !out.some((y) => y.sort === x.sort)) {
      if ((x.fig && b[i - 1]?.sort === 'at') || (x.sort === 'market' && b[i - 1]?.sort === 'of')) out.push(b[i - 1]!);
      out.push(x);
      new1.add(x);
    }
  });
  return [...front, ...out.flatMap((x) => (x.counts ? [x, word('unit', 'unit')] : [x]))];
}
const AND: Word = { sort: 'and', can: new Set(['and']), said: 'and' };
class Asked extends Error {
  /** Null: all of it was taken back, and nothing is prepared. */
  constructor(readonly want: Want | null) {
    super();
  }
}

/** The words of a sentence, with a sign before a figure as a word of its own. */
const said = (sentence: string, all: readonly Market[]): Word[] => downTo(spelled(sentence, all));
const spelled = (sentence: string, all: readonly Market[]): Word[] =>
  shaped(
    untold(
      wordsOf(
        tidy(sentence)
          .replace(/\s*[—–]\s*(?!\$?\d)|(?<=\p{L})[—–](?=[\p{L}$\d])|;/gu, ', ')
          .replace(/(?<=\p{L}) decimal (?=\p{L})/giu, ' point ')
          .replace(
            /(?<!\p{L})(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+) and a half (?=cents?|percent|per cent|%|bucks|dollars|x(?!\p{L}))/giu,
            (_x, k: string) =>
              `${({ one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 } as Record<string, number>)[k.toLowerCase()] ?? k}.5 `,
          )
          .replace(
            /(?<!\p{L})(?:twice|double|two times|doppelt so viel wie|das doppelte von dem was|das doppelte vom|zweimal) (?:what |the |das |my |mein )?(?:amount )?(?:i['’]?m |i am |ich )?(?:risking|risk|risiko|riskiere?)(?!\p{L})/giu,
            '2r',
          )
          .replace(
            /(?<!\p{L})(?:three times|triple|dreimal|das dreifache von dem was|das dreifache vom) (?:what |the |das |my |mein )?(?:i['’]?m |i am |ich )?(?:risking|risk|risiko|riskiere?)(?!\p{L})/giu,
            '3r',
          )
          .replace(
            /(?<!\p{L})(?:einen?|['’]?nen|n|ein|a|an|en) (fuffi|fuffziger|fünfziger|fuenfziger|hunni|hunderter|hunni|zwanni|zwanziger|zwanzger|zehner|tausender|grand|tenner|fiver|hundo)(?!\p{L})/giu,
            (_x, k: string) =>
              `${({ fuffi: 50, fuffziger: 50, fünfziger: 50, fuenfziger: 50, hunni: 100, hunderter: 100, hundo: 100, zwanni: 20, zwanziger: 20, zwanzger: 20, zehner: 10, tenner: 10, fiver: 5, tausender: 1000, grand: 1000 } as Record<string, number>)[k.toLowerCase()]} dollar`,
          )
          .replace(/(?<=^|\s)\+\s?(?=[$\d])/g, 'plus ')
          .replace(/(?<=^|\s)[-−–](?=\$?\d)/g, 'minus '),
        all,
      ).words,
    ),
  );

/** Where somebody begins to say why. */
const REASON =
  /^(?:no need|no need to|no time|keine zeit|weil|denn|because|cause|cos|coz|since|ich bin|ich hab|ich habe|i am|im|ive|i have|i think|i feel|he|she|it|its|das ist|das war|hab|bin|man|my|mein\w*|the|der|die|das)$/;
/** "…, I'm just not brave": a remark behind a comma that holds nothing an order is made of. Then its words don't count. */
function remarks(words: readonly Word[]): Word[] {
  const out: Word[] = [];
  let from = 0;
  for (let i = 0; i <= words.length; i++) {
    if (i < words.length && words[i]!.sort !== 'end') continue;
    const p = words.slice(from, i);
    if (!(
      out.length &&
      p.some((w) => w.sort === 'unknown') &&
      REASON.test(p[0]!.said) &&
      p.every(
        (w) =>
          w.sort === 'unknown' ||
          w.sort === 'fill' ||
          w.sort === 'it' ||
          w.sort === 'to' ||
          (w.sort === 'buy' && /^(?:get|have)$/.test(w.said)),
      )
    ))
      out.push(...(out.length ? [{ sort: 'end' as const, can: new Set<Sort>(['end']), said: ',' }] : []), ...p);
    from = i + 1;
  }
  return out;
}
/**
 * The words nobody knows are passed over only where they can't matter: none of them is one that turns a wish, puts it off, compares or counts, and none
 * stands beside a bare number, which would then be a number about something else.
 */
/** "Oh dear, ETH down again, what a mood": a market, a direction and words nobody knows, and nothing that asks for anything. */
const idle = (words: readonly Word[]): boolean =>
  !words.some((w) => w.fig || VERBS.has(w.sort) || ['long', 'short', 'do', 'out', 'add'].includes(w.sort));
function harmless(words: readonly Word[]): boolean {
  if (words.some((w) => w.odd && (CAREFUL.has(w.said) || COUNTS.test(w.said)))) return false;
  const quiet = (w: Word | undefined): boolean => !!w && !w.odd && (w.sort === 'fill' || w.sort === 'it' || w.sort === 'of');
  for (let i = 0; i < words.length; i++) {
    const f = words[i]!.fig;
    if (!f) continue;
    let a = i - 1,
      b = i + 1;
    while (quiet(words[a])) a--;
    while (quiet(words[b])) b++;
    if (f.is !== 'X' && (words[a]?.odd || (f.is !== 'D' && words[b]?.odd))) return false;
    // "Mit zweier Hebel", "Chance dreißig": a word nobody knows beside a leverage, a stop or a condition.
    // "The dentist wants 600 dollars": a figure in a part that says nothing about a trade.
    while (words[a] && words[a]!.sort !== 'end') a--;
    while (words[b] && words[b]!.sort !== 'end') b++;
    const part = words.slice(a + 1, b);
    if (
      part.some((w) => w.odd) &&
      !part.some(
        (w) =>
          VERBS.has(w.sort) ||
          ['do', 'market', 'long', 'short', 'stop', 'target', 'lever', 'margin', 'risk', 'up', 'down'].includes(w.sort),
      )
    )
      return false;
  }
  for (const p of parts(words)) {
    if (!p.some((w) => w.odd) || !p.some((w) => w.fig || w.sort === 'market')) continue;
    // "Auf einen Rückgang bei Apple, 400 Dollar": what is to be done is said in words that are known, or it isn't known.
    if (
      !p.some((w) =>
        [
          'buy',
          'sell',
          'close',
          'cancel',
          'flip',
          'alert',
          'out',
          'halve',
          'move',
          'long',
          'short',
          'up',
          'down',
          'stop',
          'target',
        ].includes(w.sort),
      )
    )
      return false;
    // "Wenn's auf 92 steigt, ist Feierabend": what should happen then is the word that isn't known.
    if (p.some((w) => w.sort === 'when')) return false;
    // "Petrol is at 1.90 again", "pull the pin at 91": a price beside it may be the price of that.
    if (
      p.some(
        (w, i) =>
          w.fig &&
          w.fig.is !== 'X' &&
          p[i - 1]?.sort === 'at' &&
          (/(?:^| )(?:is|steht|liegt|kostet|costs|was|ist)$/.test(p[i - 2]?.said ?? '') ||
            !p.some((y) => y.sort === 'market' || y.sort === 'stop' || y.sort === 'target')),
      )
    )
      return false;
    if (
      p.some(
        (w, i) =>
          w.odd &&
          [p[i - 1], p[i + 1]].some(
            (y) =>
              y &&
              ['lever', 'stop', 'target', 'risk', 'margin', 'order', 'free', 'account', 'loss', 'gain', 'lose', 'win'].includes(y.sort),
          ),
      )
    )
      return false;
    // "Short version buy …": two ways, and the word that would explain it isn't known.
    if (p.some((w) => w.sort === 'buy') && p.some((w) => w.sort === 'short')) return false;
    // "Take the downside in the Nasdaq, risk 25": something new is opened with a word that says which way.
    const opens =
      p.some((w) => ['risk', 'margin', 'lever'].includes(w.sort) || (w.fig && w.fig.is !== 'X')) &&
      !p.some((w) => ['move', 'alert', 'close', 'sell', 'out', 'halve', 'order', 'flip', 'cancel'].includes(w.sort));
    if (
      opens &&
      p.some((w) => w.sort === 'market') &&
      !p.some((w) => ['buy', 'long', 'short'].includes(w.sort)) &&
      !(p.some((w) => w.sort === 'stop' || w.sort === 'target') && p.filter((w) => w.fig).length === 1)
    )
      return false;
    // "Mit dem Short auf 15 hochgehen": up to so many, or so many more.
    if (
      !p.some((w) => ['move', 'stop', 'target', 'lever', 'when', 'alert'].includes(w.sort)) &&
      p.some((w, i) => w.fig && w.fig.is !== 'X' && p[i - 1]?.sort === 'to')
    )
      return false;
  }
  // "… and put it in Foo": a name that isn't known.
  return !words.some(
    (w, i) =>
      w.odd &&
      /^(?:into|in|auf|on|gegen|against|for|fuer|of|von)$/.test(words[i - 1]?.said ?? '') &&
      !words.slice(i + 1, i + 4).some((y) => y.sort === 'market') &&
      !words.slice(0, i).some((y) => y.sort === 'market'),
  );
}
const GERMAN =
  /(?<!\p{L})(?:ich|mir|kauf\p{L}*|verkauf\p{L}*|hol\p{L}*|nimm|gib|mein\p{L}*|und|für|fuer|bei|auf|mit|den|das|der|von|vom|zu|bitte|schließ\p{L}*|steck\p{L}*|möchte|hätte|stück|münzen)(?!\p{L})/iu;
/** Somebody changes their mind: then every word of it counts. */
export const CHANGED =
  /(?<!\p{L})(?:no|nope|nah|nee|nein|ne|actually|sorry|wait|warte|scratch|rather|lieber|doch|instead|stattdessen|reflection|thought|moment|halt|meinte|ich meine?|meine? ich|meant|mean|oops|ups|hoppla|quatsch|oder|or)(?!\p{L})/iu;
/** The words of a sentence for the check on what others read: a question where the words themselves need one, null where they say no order at all. */
export function wordsIn(sentence: string, all: readonly Market[]): Word[] | Want | null {
  try {
    return said(sentence, all);
  } catch (e) {
    if (e instanceof Asked) return e.want;
    if (e instanceof Uncovered) return null;
    throw e;
  }
}
/** Null: a word in it isn't accounted for. `odd`: words nobody knows are passed over and noted there, for a reader who then asks. */
export function covered(
  s: Mine,
  look: Look,
  all: readonly Market[],
  sentence: string,
  how: Hows,
  tell?: { why?: string },
  odd?: string[],
): Heard | null {
  if (sentence.length > 400) return null;
  try {
    // "Two Litecoi— two Solana": a false start, and the same count again.
    let words = remarks(said(repeated(sentence).replace(/(?<!\p{L})(\p{L}+|\d[\d.,]*) \p{L}{3,}[—–-]{1,2} (?=\1 \p{L})/giu, ''), all));
    if (odd) {
      odd.push(...words.filter((w) => w.sort === 'unknown').map((w) => w.said));
      words = words.map((w) =>
        w.sort === 'unknown' ? { ...w, odd: true as const, sort: 'fill' as const, can: new Set<Sort>(['fill']) } : w,
      );
    }
    // "Could you close it?" asks for something to be done.
    const asks =
      /\?\s*$/.test(sentence) &&
      !/[.!;:,—–]\s*(?:(?:hey|ok|okay|and|und|so|please|bitte|also)[, ]+)*(?:(?:can|could|would|will) (?:we|you|u|i)|(?:kann|kannst|könn\p{L}*|würd\p{L}*) (?:ich|du|sie|wir|man))(?! (?:lose|make|earn|get liquidated|verlier\p{L}*|verdien\p{L}*))(?!\p{L})[^.?!]*\?\s*$/iu.test(
        sentence,
      ) &&
      !/^\W*(?:(?:hey|hi|ok|okay|and|und|so|please|bitte|also)[, ]+)*(?:(?:is there )?(?:any|a) (?:chance|way) (?:of|to|you|i)|für .*geht (?:das|des)|can|could|would|will|may|might|kann|kannst|k(?:ö|oe)nn\p{L}*|w(?:ü|ue)rd\p{L}*|chasch|mag|magst|darf|(?:is|would) it (?:be )?possible to|are you able to|(?:ist|wäre|waere) es (?:möglich|moeglich|machbar))(?!\p{L})/iu.test(
        sentence,
      );
    words = words.filter((w) => !/^\?+$/.test(w.said));
    // "Bei Solana zehn Coins eindecken": who is short buys back what they sold.
    const shorted = words.some((w) => w.sort === 'market' && s.pos.some((p) => p.dir === -1 && w.coin?.ms.some((m) => m.id === p.market)));
    if (shorted && !words.some((w) => w.sort === 'long'))
      words = words.map((w) =>
        /^(?:eindecken|deck ein|cover)$/.test(w.said) ? { ...w, sort: 'close', can: new Set<Sort>(['close']) } : w,
      );
    // "I was going to short oil, but …": what somebody meant to do once.
    if (
      /(?:^|\W)(?:was|were) (?:going|about|planning|thinking) (?:to|of)(?!\p{L})|(?:^|\W)wollte (?:eigentlich|erst|zuerst)/iu.test(sentence)
    )
      return null;
    // "Is the stop still at 47,500": whether it is, and nothing to set.
    if (
      /^\W*(?:(?:and|und|so|hey|also)[, ]+)*(?:is|are|ist|sind|steht|liegt) (?:the|my|there|der|die|das|mein\w*) /iu.test(sentence) &&
      !/^\W*is there (?:any|a) (?:way|chance)/i.test(sentence)
    )
      return null;
    if (asks || !words.length || words.some((w) => w.sort === 'unknown')) return null;
    // "BTC isolated" is how its margin is held, and the strict reader knows it.
    if (/(?<!\p{L})(?:isolated|isoliert|cross)(?!\p{L})/iu.test(sentence) && !words.some((w) => w.fig)) return null;
    // "I want 0.5 BTC in dollars": what that comes to.
    if (/ in (?:usd|dollars?|euros?)\W*$/i.test(sentence) && !words.some((w) => VERBS.has(w.sort) || w.fig?.is === 'D')) return null;
    // "500 dollars of BTC": how much that is, and nothing to do. Said as a sentence of its own, "$320 of Litecoin.", it is what somebody wants.
    if (
      !/[.!]\s*$/.test(sentence) &&
      !/(?<!\p{L})(?:want|like|need|give|get|take|will|m(?:ö|oe)chte?|brauch\p{L}*|gib|nehm\p{L}*|bitte|please)(?!\p{L})/iu.test(
        sentence,
      ) &&
      /\d/.test(sentence) &&
      words.some((w) => w.sort === 'of') &&
      words.every((w) => w.fig || ['of', 'market', 'fill', 'end'].includes(w.sort))
    )
      return null;
    // "Reicht es für 15 ZEC": whether the money is there, and nothing to do.
    if (
      /^\W*(?:(?:hey|ok|okay|und|so|also|sag mal)[, ]+)*(?:reicht|reichen|langt|genügt|is there enough|do i have enough|have i got enough|hab(?:e)? ich (?:noch )?genug)(?!\p{L})/iu.test(
        sentence,
      )
    )
      return null;
    if (
      words.some(
        (w, i) => w.sort === 'not' && !(words.slice(0, i).some((y) => y.sort === 'fix') && VERBS.has(words[i + 1]?.sort ?? 'fill')),
      )
    )
      return null;
    const x: Ctx = {
        s,
        look,
        all,
        how,
        german: GERMAN.test(sentence),
        keeps:
          /(?<!\p{L})(?:to (?:hold|keep|own)|zum (?:halten|behalten|liegenlassen|liegen lassen)|long[- ]term|langfristig)(?!\p{L})/iu.test(
            sentence,
          ),
      },
      wants: Want[] = [];
    let before: Clause | null = null,
      sold: Amount | null = null,
      kept: Clause | null = null;
    const right = dealt(corrected(words));
    if (shared(right)) return { wants: [ask('That much for each of them, or for all of them together?')], sure: 1 } as Heard;
    const list = arranged(
      x,
      parts(right)
        .filter((p) => !p.every((w) => QUIET.has(w.sort)))
        .map((p) => conditioned(clauseOf(p))),
    );
    // "Leave Ethereum alone and close the rest."
    for (const [i, c] of list.entries()) {
      const k = list[i - 1];
      if (
        !k ||
        !c.has.has('rest') ||
        c.markets.length ||
        c.size ||
        c.loose.length ||
        c.part !== null ||
        c.prices.length ||
        !(c.has.has('close') || c.has.has('sell') || c.has.has('out')) ||
        !k.has.has('keep') ||
        !k.markets.length ||
        k.stop ||
        k.target ||
        k.size
      )
        continue;
      c.has.delete('rest');
      c.has.add('all');
      c.has.add('except');
      c.kind ??= 'trade';
      c.except = { ...k, has: new Set([...k.has].filter((y) => y !== 'keep')) };
      list.splice(i - 1, 1);
      break;
    }
    // "Long at 0.80. At 0.75 out, at 0.95 too": one is the stop and the other the target.
    for (let i = 1; i < list.length; i++) {
      const [o, c] = [list[i - 1]!, list[i]!];
      if (
        o.stop ||
        o.target ||
        o.markets.length !== 1 ||
        !(o.sides.some((d) => !d.own) || (o.has.has('buy') && o.size)) ||
        !(c.has.has('out') || c.has.has('close') || c.has.has('sell')) ||
        c.markets.length ||
        c.size ||
        c.part !== null ||
        c.loose.length ||
        c.groups.size ||
        c.stop ||
        c.target ||
        c.prices.length !== 2
      )
        continue;
      const m = marketOf(x, o.markets[0]!, o.kind ?? 'trade');
      if (m === 'which') continue;
      const mark = look.mark(m.id);
      if (mark === null) continue;
      const from = o.prices[0] === undefined ? mark : asPrice(o.prices[0], o.or.get(o.prices[0]) ?? [], mark),
        [lo, hi] = c.prices.map((v) => asPrice(v, c.or.get(v) ?? [], mark)).sort((a, b) => (a < b ? -1 : 1)) as [Amount, Amount];
      if (lo >= from || hi <= from) continue;
      const down = o.sides.some((d) => d.side === 'short');
      o.stop = { is: 'price', v: down ? hi : lo, or: [] };
      o.target = { is: 'price', v: down ? lo : hi, or: [] };
      o.has.add('stop').add('target');
      list.splice(i, 1);
      i--;
    }
    for (const c of list) {
      if (c.has.has('keep') && !c.has.has('close') && !c.has.has('sell')) {
        // "Leave the cash": nothing is asked of it.
        if (c.size?.is === 'free' && !c.markets.length && !c.groups.size && !c.sides.length) continue;
        // "… and the stop stays."
        if ((c.has.has('stop') || c.has.has('target')) && !c.stop && !c.target && !c.loose.length && !c.prices.length) continue;
        if (kept) give();
        kept = c;
        before = c;
        continue;
      }
      // "… and sell the coins", "… and put the stop to entry": still about the one before.
      if (
        !c.markets.length &&
        !c.groups.size &&
        !c.sides.length &&
        c.runs === null &&
        !c.many &&
        !c.has.has('all') &&
        !c.has.has('order') &&
        before?.markets.length === 1 &&
        (c.kind !== null ||
          /(?:^| )(?:it|its|that|this|da|dem|den|damit|rest)(?: |$)/.test(c.said) ||
          ['stop', 'target', 'margin', 'lever', 'alert', 'halve', 'flip'].some((k) => c.has.has(k as Sort)))
      )
        c.markets = [{ ...before.markets[0]!, kind: c.kind }];
      if (
        !c.markets.length &&
        c.has.has('order') &&
        !c.many &&
        !c.has.has('all') &&
        !c.size &&
        before?.markets.length === 1 &&
        s.orders.some((o) => before!.markets[0]!.ms.some((m) => m.id === o.market))
      )
        c.markets = [{ ...before.markets[0]!, kind: null }];
      // "I want the three greens reduced, take half of each."
      if (
        !c.markets.length &&
        !c.groups.size &&
        !c.sides.length &&
        before &&
        !before.markets.length &&
        (before.groups.size || before.sides.length) &&
        /(?:^| )(?:each|them|those|of each|jede\w*|davon|die|em)(?: |$)/.test(c.said)
      ) {
        c.groups = before.groups;
        c.sides = before.sides;
        c.count ??= before.count;
        c.many = true;
      }
      if (!c.markets.length && before?.markets.length === 1 && c.sides.length && c.size && /(?:^| )(?:one|einen?|nen)(?: |$)/.test(c.said))
        c.markets = [{ ...before.markets[0]!, kind: 'trade' }];
      // "Get out of my only stock trade, close it completely": the same once more, and never everything.
      const again =
        !c.markets.length &&
        !c.groups.size &&
        !c.sides.length &&
        !c.many &&
        !c.size &&
        !c.loose.length &&
        !c.prices.length &&
        c.part === null &&
        c.kind === null &&
        c.lever === null &&
        !c.stop &&
        !c.target &&
        !['trades', 'order', 'stop', 'target', 'lever', 'margin', 'rest', 'except', 'flip', 'when'].some((k) => c.has.has(k as Sort)) &&
        (['close', 'sell', 'out'].some((k) => c.has.has(k as Sort)) || (c.has.has('all') && !c.has.has('buy')));
      if (again && wants.length === 1 && /(?:^| )(?:both|beide\w*)(?: |$)/.test(c.said))
        throw new Asked(ask('The trade and the coins, or which of them?'));
      // "Two times leverage, that's the Solana one, close it": which one it is, and no other leverage.
      if (
        again &&
        wants.length &&
        wants.every((w) => w.is === 'order' && / \d[\d.]*x$/.test(w.line) && !/^(?:long|short|buy) /.test(w.line))
      )
        throw new Asked(ask('Close it, or only change its leverage?'));
      if (
        again &&
        before &&
        wants.length &&
        wants.every((w) => w.is === 'order' && w.line.startsWith('close ')) &&
        !/(?:^| )(?:alles|everything|all of them)(?: |$)/.test(c.said)
      )
        continue;
      const got = does(x, c, before, sold);
      // "Buy it at 75 and sell the lot at 90 or 70": while a part about the new order is still asked, the order isn't whole.
      if (
        got.wants.some((w) => w.is === 'ask') &&
        before?.markets.length === 1 &&
        c.markets.length <= 1 &&
        (!c.markets.length || c.markets[0]!.ms[0]!.base === before.markets[0]!.ms[0]!.base) &&
        wants.some((w) => w.is === 'order' && /^(?:long|short|buy) /.test(w.line))
      )
        return { wants: got.wants.filter((w) => w.is === 'ask').slice(0, 1), sure: 2, ...(odd?.length ? {} : { every: true as const }) };
      // "Sell the 45, or is it $45?, and put that into XRP": how much comes in isn't known yet.
      if (c.size?.is === 'proceeds' && wants.at(-1)?.is === 'ask')
        return { wants: wants.slice(-1), sure: 2, ...(odd?.length ? {} : { every: true as const }) };
      wants.push(...got.wants);
      sold = got.sold;
      before = c;
    }
    if (!wants.length) return null;
    if (kept && !spared(x, kept, wants)) return null;
    // "One of my winning longs can come off": which of them wasn't said.
    if (
      wants.filter((w) => w.is === 'order' && w.line.startsWith('close ')).length > 1 &&
      /(?<!\p{L})(?:one of (?:my|the|these|those|them)|(?:eine[rnms]?|einer) (?:von|meiner|der|dieser))(?!\p{L})/iu.test(sentence)
    )
      return {
        wants: [ask('Which one?', wants.flatMap((w) => (w.is === 'order' ? [w.line] : [])).slice(0, 4))],
        sure: 2,
        ...(odd?.length ? {} : { every: true as const }),
      };
    // "Bitcoin, fifty": a name and a bare number say neither what to do nor fifty of what. "Fifty on Google" is money.
    if (
      !/(?<!\p{L})(?:for|für|fuer|on|onto|auf|into|in) /iu.test(sentence) &&
      words.filter((w) => w.sort !== 'fill' && w.sort !== 'end').every((w) => w.sort === 'market' || w.fig?.is === 'N') &&
      list.length === 1
    ) {
      const n = list[0]!.markets[0],
        many = words.filter((w) => w.fig);
      if (n && many.length === 1 && many[0]!.fig!.v >= 10n * ONE && many[0]!.fig!.v % ONE === ZERO) {
        const v = text(many[0]!.fig!.v);
        return {
          wants: [
            ask(`Buy $${v} of ${n.ms[0]!.base}, or ${v} ${n.ms[0]!.base}?`, [
              `buy ${(n.ms.find((m) => m.id.endsWith('-USDC')) ?? n.ms[0]!).id} $${v}`,
            ]),
          ],
          sure: 2,
          ...(odd?.length ? {} : { every: true as const }),
        };
      }
    }
    // A part nobody can place ("… and at 40 then"): what stands beside it may be missing just that.
    const loose = wants.find((w) => w.is === 'ask' && w.words.startsWith('Which market?'));
    // "Pepe at 0.000004, and then short Doge": the first may be what the second waits for.
    const first = wants[0];
    if (
      first?.is === 'ask' &&
      wants.length > 1 &&
      /(?<!\p{L})(?:then|dann)(?!\p{L})/iu.test(sentence) &&
      list[0] &&
      (list[0].prices.length || list[0].loose.length) &&
      !list[0].size
    )
      return { wants: [first], sure: 2, ...(odd?.length ? {} : { every: true as const }) };
    if (loose && wants.some((w) => w.is === 'order')) return { wants: [loose], sure: 2, ...(odd?.length ? {} : { every: true as const }) };
    // "Two ether, oh, a comma is missing, 0.2 ether": twice the same thing, and at once.
    const now = list.filter(
      (c) =>
        c.markets.length === 1 &&
        c.size &&
        !c.prices.length &&
        !c.when &&
        !c.has.has('add') &&
        (c.has.has('buy') || c.sides.some((d) => !d.own)),
    );
    const all1 = list.filter((c) => c.markets.length === 1 && (c.has.has('buy') || c.sides.some((d) => !d.own)));
    if (
      wants.filter((w) => w.is === 'order' && /^(?:long|short|buy) /.test(w.line)).length > 1 &&
      all1.some(
        (c, i) =>
          !c.size &&
          !c.loose.length &&
          c.part === null &&
          !c.rungs.length &&
          all1.slice(0, i).some((k) => k.markets[0]!.ms[0]!.base === c.markets[0]!.ms[0]!.base),
      )
    )
      give('a second one with no amount');
    if (
      now.some((c, i) =>
        now
          .slice(0, i)
          .some(
            (k) =>
              k.markets[0]!.ms[0]!.base === c.markets[0]!.ms[0]!.base && k.sides.at(-1)?.side === c.sides.at(-1)?.side && k.kind === c.kind,
          ),
      )
    )
      throw new Asked(ask('Both of them, or only the second?'));
    // A stop, a target and a leverage that were said stand in an order, or it isn't all of it.
    if (wants.length && !wants.some((w) => w.is === 'ask')) {
      const all2 = wants.map((w) => (w.is === 'ask' ? '' : w.line)).join(' & ');
      if (list.some((c) => c.target) && !/ target | at |^close|cancel|alert|tell/.test(all2)) give('the target');
      if (list.some((c) => c.stop) && !/ stop | at |cancel|alert|tell/.test(all2)) give('the stop');
    }
    // Every market that was named stands in an order, or in a question about one.
    if (!wants.some((w) => w.is === 'ask')) {
      const lines = wants.flatMap((w) => (w.is === 'ask' ? [] : [w.line.toLowerCase()])),
        lost = list
          .flatMap((c) => c.markets)
          .find(
            (n) =>
              !lines.some((l) => /everything/.test(l) || n.ms.some((m) => l.includes(m.base.toLowerCase()))) && !kept?.markets.includes(n),
          );
      if (lost) give(`${lost.said} was named, and is nowhere`);
    }
    // The strict reader found something to ask, or read something else.
    const off = wants.find((w) => w.is === 'order' && !w.said.draft && !w.open);
    if (off) {
      if (tell) tell.why = `strict: ${'line' in off ? off.line : ''}`;
      return null;
    }
    // "Stop at 48,200 and target at 52,000": one trade, one order.
    for (let i = 1; i < wants.length; i++) {
      const [k, w] = [wants[i - 1]!, wants[i]!],
        [m, n] = [k, w].map((y) => (y.is === 'order' ? /^(\S+) ((?:no )?(stop|target)(?: \S+)?)$/.exec(y.line) : null));
      if (m && n && m[1] === n[1] && m[3] !== n[3])
        wants.splice(i-- - 1, 2, line(x, `${m[1]} ${m[3] === 'stop' ? m[2] : n[2]} ${m[3] === 'stop' ? n[2] : m[2]}`));
    }
    return {
      // "I wanted out of my short anyway, so bye to it": the same close said twice is one close.
      wants: wants.filter(
        (w, i) =>
          !(
            w.is === 'order' &&
            /^(?:close|cancel) \S+$/.test(w.line) &&
            wants.slice(0, i).some((k) => k.is === 'order' && k.line === w.line)
          ),
      ),
      sure: 2,
      ...(!odd?.length ||
      (list.every((c) => c.markets.length > 0) && !CHANGED.test(sentence) && harmless(words) && !idle(words) && !grown(x, list, wants))
        ? { every: true as const }
        : {}),
    };
  } catch (e) {
    if (e instanceof Asked) return { wants: e.want ? [e.want] : [], sure: 2, ...(odd?.length ? {} : { every: true as const }) };
    if (e instanceof Uncovered) {
      if (tell) tell.why = `${e.message} ${e.stack?.split('\n')[2]?.replace(/^.*:(\d+:\d+).*$/, '$1') ?? ''}`;
      return null;
    }
    throw e;
  }
}
/** "Scale the Tesla short back by one share": beside a word nobody knows, more of what they already have is only taken for that where it was said plainly. */
const grown = (x: Ctx, list: readonly Clause[], wants: readonly Want[]): boolean =>
  (wants.some((w) => w.is === 'order' && / \d[\d.]*x$/.test(w.line)) && !list.some((c) => c.markets.length)) ||
  list.some(
    (c) =>
      !['buy', 'close', 'sell', 'add'].some((k) => c.has.has(k as Sort)) &&
      (c.size !== null || c.loose.length > 0) &&
      ((c.sides.length > 0 && c.markets.some((n) => x.s.pos.some((p) => n.ms.some((m) => m.id === p.market)))) ||
        (c.kind === 'coin' && c.markets.some((n) => x.s.coins.some((k) => n.ms.some((m) => m.id === k.market))))),
  );
/** What has to happen first. "If BTC falls to 48,000, buy ETH", "buy ETH once BTC hits 48,000": the name behind the "if" is watched, the other is traded. */
function conditioned(c: Clause): Clause {
  if (!c.has.has('when') || c.prices.length !== 1 || c.when) return c;
  const [first, second, more] = c.markets;
  if (more) give('three names and a condition');
  if (first && second) {
    const watched = first.at < c.asked && second.at > c.asked ? second : first;
    c.when = { market: watched, price: c.prices[0]!, way: null };
    c.markets = [watched === first ? second : first];
  } else if (!c.has.has('alert') && !c.has.has('close') && !c.has.has('sell') && c.kind !== 'coin')
    c.when = { market: null, price: c.prices[0]!, way: null };
  if (c.when) c.prices = [];
  return c;
}
const SAME = /(?:^| )(?:same|the same|das gleiche|gleiche|dasselbe|selbe|genauso|ebenso|ditto)(?: |$)/;
/** What several parts of one sentence share: the way a list of orders goes, a stop that is said later, a price to get out at. */
function arranged(x: Ctx, list: Clause[]): Clause[] {
  const out: Clause[] = [],
    has = (c: Clause, ...k: Sort[]): boolean => k.some((y) => c.has.has(y)),
    plain = (c: Clause): boolean =>
      !c.groups.size &&
      !c.nots.size &&
      !c.except &&
      c.runs === null &&
      c.count === null &&
      !c.when &&
      !c.by &&
      !c.rungs.length &&
      !c.clash &&
      c.part === null,
    amount = (c: Clause): boolean => c.size !== null || c.loose.length > 0,
    opening = (c: Clause): boolean =>
      c.markets.length === 1 &&
      !has(c, 'close', 'cancel', 'flip', 'alert', 'keep', 'halve', 'double', 'margin', 'order', 'proceeds') &&
      !(has(c, 'move') && !(amount(c) && c.sides.some((d) => !d.own))) &&
      !(has(c, 'sell', 'out') && !c.sides.some((d) => !d.own)) &&
      (c.sides.some((d) => !d.own) || amount(c) || c.rungs.length > 0 || has(c, 'buy')),
    // Nothing but a stop, a target or a leverage.
    guard = (c: Clause): boolean =>
      plain(c) &&
      !amount(c) &&
      !c.prices.length &&
      !!(c.stop || c.target || c.lever !== null) &&
      !c.sides.length &&
      !has(c, 'buy', 'sell', 'close', 'out', 'cancel', 'flip', 'alert', 'keep', 'move', 'margin', 'order', 'double', 'halve', 'when'),
    base = (c: Clause): string | undefined => c.markets[0]?.ms[0]?.base,
    into = (o: Clause, c: Clause): void => {
      const one = <K extends 'stop' | 'target' | 'lever' | 'kind'>(k: K): void => {
        if (c[k] === null) return;
        if (o[k] !== null && o[k] !== c[k]) give(`two of ${k}`);
        o[k] = c[k];
        if (k !== 'kind') o.has.add(k as 'stop' | 'target' | 'lever');
      };
      one('stop');
      one('target');
      one('lever');
      one('kind');
      c.or.forEach((v, k) => o.or.set(k, v));
    };
  /** So much of it again: "the same amount", "noch mal so viel". */
  const again =
    /(?:^| )(?:same (?:amount|size|money)|gleiche (?:menge|summe|betrag)|gleichen (?:betrag|menge)|(?:noch mal|nochmal|genau|genauso|ebenso|just as|as) (?:so )?(?:viel|much)|so viel)(?: |$)/;
  let ahead: Clause | null = null;
  for (const c of list) {
    const o = out.findLast(opening),
      last = out.at(-1),
      mine = o && (!c.markets.length || base(c) === base(o));
    // "Fifty into bitcoin and ether, forty of it in ether": a share of the first amount, not another one.
    if (
      o &&
      o === last &&
      o.size?.is === 'usd' &&
      c.markets.length === 1 &&
      amount(c) &&
      c.size?.is !== 'proceeds' &&
      /(?:^| )(?:davon|thereof|of (?:it|that|those|which))(?: |$)/.test(c.said)
    )
      throw new Asked(ask('How much goes into each?'));
    // "A quarter into Ether, I want to buy it at 1,500": the price of what was only just said.
    if (
      o &&
      o === last &&
      !c.markets.length &&
      c.size === null &&
      plain(c) &&
      (c.prices.length === 1 ? !c.loose.length : c.loose.length === 1 && /(?:^| )(?:zu|at|bei) N\d+(?: |$)/.test(c.said)) &&
      !o.prices.length &&
      !o.when &&
      !o.stop &&
      !o.target &&
      has(c, 'buy') &&
      !c.sides.length &&
      !c.stop &&
      !c.target &&
      c.lever === null
    ) {
      o.prices.push(c.prices[0] ?? c.loose[0]!.v);
      if (has(c, 'limit', 'order')) o.has.add('limit');
      continue;
    }
    // "Palantir short, out when the share gets to 212": that share.
    if (
      o &&
      o === last &&
      !c.markets.length &&
      c.groups.size === 1 &&
      (c.groups.has('stock') || c.groups.has('coins' as Group)) &&
      !c.many &&
      c.count === null &&
      (c.when || c.prices.length === 1) &&
      has(c, 'out', 'close', 'sell')
    )
      c.groups.clear();
    // "Sell 0.005 of Bitcoin and of Ether 0.1", "take 20 off both my BTC and ETH longs".
    if (
      last &&
      has(last, 'sell', 'close', 'out') &&
      !has(last, 'buy') &&
      !last.sides.some((d) => !d.own) &&
      c.markets.length === 1 &&
      !c.stop &&
      !c.target &&
      c.lever === null &&
      !c.when &&
      !has(c, 'do', 'proceeds', 'keep', 'except', 'add') &&
      ![...c.has].some((k) => VERBS.has(k)) &&
      (/^(?:von|vom|from|off|of|aus) /.test(c.said) || /(?:^| )(?:both|beide\w*)(?: |$)/.test(last.said))
    ) {
      c.has.add('sell');
      c.sides = c.sides.map((d) => ({ ...d, own: true }));
    }
    // "Long Ether with 500, and get me out if it drops 3%."
    if (o && c.swing && (!c.markets.length || base(c) === base(o)) && out.filter(opening).length === 1 && !amount(c) && !c.sides.length) {
      const k = o.sides.some((d) => d.side === 'short') === c.swing.down ? 'target' : 'stop';
      if (o[k]) give(`two of ${k}`);
      o[k] = { is: 'percent', v: c.swing.v };
      o.has.add(k);
      continue;
    }
    // "A hundred of margin to Solana and fifty to Hype."
    if (
      last &&
      (last.size?.is === 'margin' || last.size?.is === 'usd') &&
      has(last, 'margin') &&
      has(last, 'add', 'do', 'out', 'move') &&
      !last.sides.some((d) => !d.own) &&
      c.markets.length === 1 &&
      !c.sides.some((d) => !d.own) &&
      c.lever === null &&
      !c.stop &&
      !c.target &&
      c.size?.is !== 'proceeds' &&
      !has(c, 'margin') &&
      ![...c.has].some((k) => VERBS.has(k))
    ) {
      const v =
        c.size && 'v' in c.size && c.size.is !== 'units' ? c.size.v : c.loose.length === 1 ? c.loose[0]!.v : give('how much of margin');
      c.size = { is: last.size.is, v };
      c.loose = [];
      for (const k of ['margin', 'add', 'out', 'do'] as const) if (has(last, k)) c.has.add(k);
    }
    // "Sell my LINK coins at 9 and half of the Bitcoin coins at 55,000": sold as well.
    if (
      last &&
      has(last, 'sell', 'close') &&
      !has(last, 'buy') &&
      !last.sides.some((d) => !d.own) &&
      c.markets.length === 1 &&
      !c.sides.some((d) => !d.own) &&
      (c.kind === 'coin' || c.markets[0]!.kind === 'coin' || c.part !== null) &&
      !c.stop &&
      !c.target &&
      c.lever === null &&
      !c.when &&
      !has(c, 'do', 'proceeds', 'to', 'add', 'keep', 'except') &&
      !/(?:^| )(?:into|in|for|fuer|dafuer)(?: |$)/.test(c.said) &&
      ![...c.has].some((k) => VERBS.has(k))
    )
      c.has.add('sell');
    // "$250 of Bitcoin at 48k, ah, just buy it now."
    if (
      o &&
      !c.markets.length &&
      !amount(c) &&
      !c.prices.length &&
      !c.when &&
      (o.prices.length || o.when) &&
      has(c, 'buy', 'do', 'long', 'short') &&
      /(?:^| )(?:now|right now|jetzt|jetzt gleich|sofort)(?: |$)/.test(c.said)
    )
      throw new Asked(ask('Now, or at that price?'));
    // "200 on Bitcoin and 100 on Litecoin, both long."
    if (o && o === last && c.sides.some((d) => !d.own) && /(?:^| )(?:both|beide\w*)(?: |$)/.test(c.said))
      for (const k of out.filter(opening)) if (!k.sides.length && !has(k, 'buy')) k.sides = c.sides.map((d) => ({ ...d }));
    // "Both at 2x."
    if (
      guard(c) &&
      !c.markets.length &&
      has(c, 'both') === false &&
      c.count === null &&
      /(?:^| )(?:both|beide\w*|each|all|jeweils)(?: |$)/.test(c.said) &&
      out.filter(opening).length > 1
    ) {
      for (const k of out.filter(opening)) into(k, c);
      continue;
    }
    // "Bitcoin for 400 and Ether for 200, both with a 5 percent stop."
    if (
      c.markets.length === 1 &&
      (amount(c) || opening(c)) &&
      /(?:^| )(?:both|beide\w*|each|jeweils)(?: |$)/.test(c.said) &&
      (c.stop || c.target || c.lever !== null) &&
      out.some(opening)
    ) {
      c.count = null;
      c.many = false;
      for (const k of out.filter(opening)) into(k, { ...c, kind: null, or: c.or });
    }
    // "… the other way round, actually", "go long instead": about the one that was only just said.
    if (
      o &&
      o === last &&
      !c.markets.length &&
      !amount(c) &&
      !c.prices.length &&
      !c.when &&
      !c.groups.size &&
      (has(c, 'flip') || (c.sides.length === 1 && !c.sides[0]!.own))
    ) {
      // "… because my barber says go long": a direction, and no word that says it takes the place of the first.
      if (
        !has(c, 'flip') &&
        o.sides.length &&
        o.sides.at(-1)!.side !== c.sides[0]!.side &&
        !/(?:^| )(?:instead|stattdessen|lieber|doch|rather|other way|andersrum|umgekehrt|change|make it|actually|besser|nur)(?: |$)/.test(
          c.said,
        )
      )
        give('two directions');
      const was = o.sides.at(-1)?.side ?? 'long',
        to: Side = c.sides.at(-1)?.side ?? (was === 'long' ? 'short' : 'long');
      o.sides = [{ side: to, at: 0, own: false }];
      if (c.lever !== null) o.lever = c.lever;
      o.stop = c.stop ?? o.stop;
      o.target = c.target ?? o.target;
      if (c.part !== null || c.by || has(c, 'close', 'cancel', 'out')) give('more than a change of side');
      continue;
    }
    // "The five Litecoin, we'd better leave them out": it goes from the list.
    if (
      c.markets.length === 1 &&
      has(c, 'out', 'keep', 'cancel') &&
      !has(c, 'buy') &&
      !c.prices.length &&
      !c.stop &&
      !c.target &&
      out.filter(opening).length > 1
    ) {
      const k = out.findIndex((q) => opening(q) && base(q) === base(c));
      if (k >= 0) {
        out.splice(k, 1);
        continue;
      }
    }
    // "… and with half of that short silver."
    if (
      o &&
      o === last &&
      c.part !== null &&
      !amount(c) &&
      c.markets.length === 1 &&
      /(?:^| )(?:davon|of that|of it|that|the amount)(?: |$)/.test(c.said) &&
      c.sides.some((d) => !d.own)
    ) {
      if (o.size?.is !== 'usd') give('a part of what');
      c.size = { is: 'usd', v: mul((o.size as { v: Amount }).v, c.part) };
      c.part = null;
    }
    // "PEPE long at 0.0000035, …, risk $35", "make it 2x".
    if (
      o &&
      o === last &&
      !c.markets.length &&
      c.size &&
      !o.size &&
      !o.loose.length &&
      !c.loose.length &&
      !c.prices.length &&
      !c.when &&
      !c.groups.size &&
      c.part === null &&
      !c.by &&
      !c.sides.some((d) => !d.own) &&
      !has(c, 'buy', 'sell', 'close', 'out', 'cancel', 'flip', 'alert', 'keep', 'add', 'order')
    ) {
      o.size = c.size;
      into(o, c);
      continue;
    }
    // "… and if it drops to 5 another 200": dollars, as the ones before.
    if (
      o &&
      o === last &&
      !c.markets.length &&
      c.loose.length === 1 &&
      !c.size &&
      (c.when || c.prices.length === 1) &&
      !has(c, 'close', 'out', 'sell', 'stop', 'target')
    ) {
      if (o.size && ['usd', 'units', 'either'].includes(o.size.is)) c.size = { is: o.size.is as 'usd', v: c.loose.pop()!.v };
      if (c.size) {
        c.markets = o.markets;
        c.sides = c.sides.length ? c.sides : o.sides.map((d) => ({ ...d }));
        c.has.delete('add');
        if (has(o, 'buy')) c.has.add('buy');
      }
    }
    // "3 percent stop only on gold", "and use 3x".
    if (guard(c)) {
      const to = c.markets.length
        ? out.findLast((k) => opening(k) && base(k) === base(c))
        : last && opening(last) && out.filter(opening).length === 1
          ? last
          : undefined;
      if (to) {
        into(to, c);
        continue;
      }
      // "Stop at 7,350 and target 7,600, go long the S&P."
      if (!c.markets.length && !out.length && !ahead && list.length > 1) {
        ahead = c;
        continue;
      }
    }
    // "… and if it falls to 50, sell".
    if (
      mine &&
      o === last &&
      c.when &&
      !c.when.market &&
      !c.prices.length &&
      !amount(c) &&
      has(c, 'out', 'close', 'sell') &&
      !has(c, 'buy')
    ) {
      c.prices = [c.when.price];
      c.when = null;
    }
    // "Reduce that to 10 percent", right after it was said.
    if (
      o &&
      o === last &&
      !c.markets.length &&
      has(c, 'move', 'out') &&
      (c.size || c.part !== null) &&
      !c.prices.length &&
      !has(c, 'close', 'sell', 'stop', 'target', 'margin')
    )
      throw new Asked(ask('How much should it be?'));
    // "Cover 26,900": where, and no amount.
    if (
      mine &&
      o === last &&
      !c.size &&
      !c.prices.length &&
      c.loose.length === 1 &&
      has(c, 'out', 'close', 'sell', 'keep') &&
      !has(c, 'buy')
    ) {
      const m = marketOf(x, o!.markets[0]!, 'trade'),
        mark = m === 'which' ? null : x.look.mark(m.id),
        at = mark === null ? ZERO : asPrice(c.loose[0]!.v, c.loose[0]!.or, mark);
      if (mark !== null && at * 2n > mark && at < mark * 2n) c.prices.push(c.loose.pop()!.v);
    }
    // "… at 7.60, stop 7.30, and take the profit at 8.50", "out at 310".
    if (
      mine &&
      o === last &&
      plain(c) &&
      !amount(c) &&
      c.prices.length === 1 &&
      !c.stop &&
      !c.target &&
      !c.sides.some((d) => !d.own) &&
      has(c, 'out', 'close', 'sell', 'gain', 'keep') &&
      !has(c, 'buy', 'order', 'cancel') &&
      !(has(c, 'close') && /(?:^| )(?:einsteig\w*)(?: |$)/.test(c.said))
    ) {
      const m = marketOf(x, o!.markets[0]!, 'trade'),
        mark = m === 'which' ? null : x.look.mark(m.id);
      if (mark === null) give('which price');
      const from =
          o!.prices.length === 1
            ? asPrice(o!.prices[0]!, o!.or.get(o!.prices[0]!) ?? [], mark!)
            : o!.when && !o!.when.market
              ? o!.when.price
              : mark!,
        at = asPrice(c.prices[0]!, c.or.get(c.prices[0]!) ?? [], mark!),
        short = o!.sides.some((d) => d.side === 'short'),
        k = at > from !== short ? 'target' : 'stop';
      if (o![k]) give(`two of ${k}`);
      o![k] = { is: 'price', v: at, or: [] };
      o!.has.add(k);
      if (c.lever !== null) o!.lever ??= c.lever;
      continue;
    }
    // "Short Brent at 91, push that up to 92."
    if (
      o === last &&
      o &&
      !c.markets.length &&
      !c.loose.length &&
      (!c.size || !amount(o)) &&
      !c.groups.size &&
      !c.sides.some((d) => !d.own && d.side !== 'long') &&
      !c.when &&
      !c.by &&
      c.prices.length === 1 &&
      o.prices.length === 1 &&
      !o.stop &&
      !o.target &&
      !c.stop &&
      !c.target &&
      has(c, 'move') &&
      !has(c, 'out', 'close', 'sell', 'cancel', 'alert', 'flip', 'gain', 'order', 'keep')
    ) {
      o.prices = c.prices;
      o.size ??= c.size;
      continue;
    }
    // "$280 on Google going up, in at 280."
    if (
      o === last &&
      o &&
      !c.markets.length &&
      plain(c) &&
      !amount(c) &&
      c.prices.length === 1 &&
      !o.prices.length &&
      !o.when &&
      !c.stop &&
      !c.target &&
      !c.sides.length &&
      !has(c, 'out', 'close', 'sell', 'cancel', 'move', 'alert', 'flip', 'gain', 'order', 'keep')
    ) {
      o.prices = c.prices;
      into(o, c);
      continue;
    }
    if (
      last &&
      o === last &&
      !has(
        c,
        'sell',
        'close',
        'out',
        'cancel',
        'flip',
        'alert',
        'keep',
        'move',
        'halve',
        'double',
        'order',
        'margin',
        'proceeds',
        'rest',
        'account',
      ) &&
      (!has(c, 'free') || c.size?.is === 'free')
    ) {
      const same = SAME.test(c.said),
        much = again.test(c.said) && !amount(c);
      if (much && !c.markets.length) {
        c.markets = o.markets;
        c.sides = c.sides.length ? c.sides : o.sides.map((d) => ({ ...d }));
      }
      if (much || (same && c.sides.some((d) => !d.own) && !amount(c))) {
        if (!o.size && !o.loose.length) give('the same amount of nothing');
        c.size = o.size;
        c.loose = [...o.loose];
        c.clash = null;
        c.has.delete('add');
        if (!much) c.lever ??= o.lever;
        if (has(o, 'buy') && !c.sides.length) c.has.add('buy');
      }
      // "… and at 1510 another 200."
      if (
        !c.markets.length &&
        c.size &&
        (c.prices.length === 1 || c.when) &&
        plain({ ...c, when: null }) &&
        !c.sides.some((d) => !d.own && !o.sides.some((e) => e.side === d.side))
      ) {
        c.markets = o.markets;
        c.has.delete('add');
        if (has(o, 'buy')) c.has.add('buy');
        c.sides = c.sides.length ? c.sides : o.sides.map((d) => ({ ...d }));
      }
      // "For $100 Bitcoin and for 50 Ethereum": dollars, as before.
      if (
        c.size?.is === 'either' &&
        c.size.v >= 20n * ONE &&
        o.size?.is === 'usd' &&
        /(?:^| )(?:for|fuer|on|in|into|auf) N\d+/.test(c.said)
      )
        c.size = { is: 'usd', v: c.size.v };
      if (
        o.size &&
        ['free', 'account', 'risk share'].includes(o.size.is) &&
        (c.size?.is === 'either' || c.size?.is === 'usd' || c.loose.length) &&
        !/ D\d+/.test(` ${c.said}`)
      )
        throw new Asked(ask(`How much ${base(c) ?? 'of that'}, in dollars or in percent?`));
      if (
        c.markets.length === 1 &&
        !c.sides.length &&
        (!has(c, 'buy') || (!has(o, 'buy') && !o.sides.length)) &&
        c.kind === null &&
        c.markets[0]!.kind === null &&
        (amount(c) || same || (o.size && plain(c) && !c.stop && !c.target && !c.prices.length && c.lever === null))
      ) {
        // "Short Tesla 150 and Doge 800": the second goes the way of the first.
        c.sides = o.sides.map((d) => ({ ...d }));
        if (has(o, 'buy')) c.has.add('buy');
        c.has.delete('add');
        if (o.kind === 'coin' || o.markets[0]!.kind === 'coin') c.kind = 'coin';
        if (same) {
          if (o.prices.length || o.when || [o.stop, o.target].some((l) => l && !['percent', 'margin', 'none', 'r', 'money'].includes(l.is)))
            give('the same, with prices of its own');
          c.stop ??= o.stop;
          c.target ??= o.target;
          c.lever ??= o.lever;
        }
        if (!amount(c)) {
          if (same || has(c, 'each') || has(o, 'each')) c.size = o.size;
          else c.clash ??= `How much of it in ${base(c)!.replace(/^k/, '')}, and how much in ${base(o)!.replace(/^k/, '')}?`;
        }
      }
    }
    // "If SOL falls to 55, buy SOL for 200 and Cardano for 50": both of them wait for it.
    const cond = out.findLast((k) => k.when && opening(k));
    if (
      cond &&
      !c.when &&
      last &&
      opening(last) &&
      !/(?:^| )(?:now|right now|jetzt|jetzt schon|sofort|gleich|today|heute)(?: |$)/.test(c.said)
    ) {
      if (!opening(c) || c.prices.length || c.rungs.length) give('does this wait too');
      c.when = { ...cond.when!, market: cond.when!.market ?? cond.markets[0]! };
    }
    // "… and out at 85", when it isn't said right behind the order: of what, nobody knows.
    if (
      o &&
      !c.markets.length &&
      !c.groups.size &&
      !c.sides.length &&
      !amount(c) &&
      c.prices.length === 1 &&
      has(c, 'out', 'close', 'gain')
    )
      throw new Asked(ask(`Out at ${text(c.prices[0]!)}: of which one?`));
    if (ahead && opening(c)) {
      into(c, ahead);
      ahead = null;
    }
    out.push(c);
  }
  if (ahead) out.unshift(ahead);
  // One question for the two of them, and none of them ready.
  if (out.some((c) => c.clash?.startsWith('How much of it in ')))
    throw new Asked(ask(out.find((c) => c.clash?.startsWith('How much of it in '))!.clash!));
  return out;
}
/** "… but leave the trade alone": none of the orders touches it. */
function spared(x: Ctx, kept: Clause, wants: readonly Want[]): boolean {
  if (
    kept.size ||
    kept.loose.length ||
    kept.prices.length ||
    kept.lever !== null ||
    kept.stop ||
    kept.target ||
    kept.part !== null ||
    kept.by ||
    kept.when
  )
    return false;
  const lines = wants.flatMap((w) => (w.is === 'ask' ? [] : [w.line])),
    coin = kept.kind === 'coin' || kept.markets.some((m) => m.kind === 'coin'),
    ids = coin
      ? x.s.coins.filter((c) => !kept.markets.length || kept.markets.some((n) => n.ms.some((m) => m.id === c.market))).map((c) => c.market)
      : kept.markets.length || kept.groups.size || kept.sides.length
        ? (theirs(x, kept) ?? [])
            .filter((p) => !kept.markets.length || kept.markets.some((n) => n.ms.some((m) => m.id === p.market)))
            .map((p) => p.market)
        : x.s.pos.map((p) => p.market);
  // What changes only a stop, a target, a leverage or an order leaves the trade and the coins open.
  const ends = lines.filter((l) => /^(?:close|flip|sell|reduce)\b/.test(l) || /^(?:long|short|buy) /.test(l));
  return !(
    coin || kept.kind === 'trade' || (!kept.has.has('order') && !kept.has.has('stop') && !kept.has.has('target')) ? ends : lines
  ).some((l) => (!coin && /everything/.test(l)) || ids.some((id) => l.includes(id)));
}
