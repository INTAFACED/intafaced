/**
 * What is worth knowing about a list of finished trades, in one or two plain sentences and a few more under them. Every figure is a sum of
 * `tradeResults`, so it is the one that Results shows, and every part says which trades it is made of.
 */
import type { Dec } from '../plug.ts';
import type { RealPast, RealTrade } from '../plug/real-trades.ts';
import { usd } from './cents.ts';
import { add, abs, cmp, div, isZero, mul, neg, sub } from './dec.ts';
import { money, percent } from './format.ts';
import { counted } from './results-said.ts';
import { FEW, groupsOf, tradeResults, type GroupBy, type TradeGroup } from './trade-results.ts';

/** The trades a part is made of. Nothing in it: all of them. */
export interface Behind {
  readonly side?: 'long' | 'short';
  readonly market?: string;
  readonly only?: { readonly by: GroupBy; readonly name: string };
  /** The worst first, where the words are about those. */
  readonly worst?: true;
}
export interface Part {
  readonly words: string;
  readonly of?: Behind;
  readonly tone?: 'pos' | 'neg';
}
export interface Finding {
  readonly id: string;
  readonly parts: readonly Part[];
}
export interface Costs {
  /** Before every cost. */
  readonly made: Dec;
  /** Above zero: paid. */
  readonly fees: Dec;
  /** Below zero: paid. */
  readonly funding: Dec;
  readonly result: Dec;
}
export const costsOf = (trades: readonly RealTrade[]): Costs => ({
  made: add('0', ...trades.map((one) => one.made)),
  fees: add('0', ...trades.map((one) => one.fees)),
  funding: add('0', ...trades.map((one) => one.funding ?? '0')),
  result: add('0', ...trades.map((one) => one.result)),
});

const cash = (v: Dec): string => usd(abs(v));
const up = (v: Dec): boolean => cmp(v, '0') >= 0;
const did = (v: Dec): string => `${up(v) ? 'made' : 'lost'} ${cash(v)}`;
const ink = (v: Dec): 'pos' | 'neg' => (up(v) ? 'pos' : 'neg');
const nameOf = (market: string): string => market.split(':').pop()!.split('-')[0]!;

/** "Your shorts lost $4,120, your longs made $9,300." The side that lost stands first. */
function sides(trades: readonly RealTrade[]): Finding {
  const [long, short] = (['long', 'short'] as const).map((side) => ({
    side,
    of: tradeResults(trades.filter((one) => one.side === side)),
  })) as [{ side: 'long' | 'short'; of: ReturnType<typeof tradeResults> }, { side: 'long' | 'short'; of: ReturnType<typeof tradeResults> }];
  if (!long.of.count || !short.of.count) {
    const { side, of } = long.of.count ? long : short;
    return {
      id: 'sides',
      parts: [
        { words: `Your ${counted(of.count, 'trade')}${of.count > 1 ? `, all ${side},` : `, a ${side},`} ` },
        { words: did(of.total), of: {}, tone: ink(of.total) },
        { words: '.' },
      ],
    };
  }
  const [first, then] = cmp(long.of.total, short.of.total) < 0 ? [long, short] : [short, long];
  return {
    id: 'sides',
    parts: [
      { words: 'Your ' },
      { words: `${first.side}s ${did(first.of.total)}`, of: { side: first.side }, tone: ink(first.of.total) },
      { words: up(first.of.total) === up(then.of.total) ? ' and your ' : ', your ' },
      { words: `${then.side}s ${did(then.of.total)}`, of: { side: then.side }, tone: ink(then.of.total) },
      { words: '.' },
    ],
  };
}

const share = (part: Dec, of: Dec): string => percent(div(part, of, 'half-up'), { places: 0 }).replace(/^\+/, '');
/** What the costs did. Of a gain they are a share, to a loss they are added. */
function costs({ made, fees, funding }: Costs, funded: boolean): Finding | null {
  if (isZero(fees) && isZero(funding)) return null;
  const paid = !funded || isZero(funding) ? '' : up(funding) ? ` Funding brought ${cash(funding)}.` : ` Funding cost ${cash(funding)}.`;
  const [gain, cost] = [cmp(made, '0') > 0, cmp(fees, '0') > 0];
  const words = !cost
    ? `Before costs you ${did(made)}. The exchange paid you ${cash(fees)} in fees.`
    : gain
      ? `Before costs you made ${cash(made)}. Fees took ${cash(fees)}${cmp(fees, made) >= 0 ? ', more than all of it' : cmp(div(fees, made, 'half-up'), '0.01') < 0 ? '' : `, ${share(fees, made)} of it`}.`
      : `Before costs you lost ${cash(made)}. Fees added ${cash(fees)}.`;
  return { id: 'costs', parts: [{ words: words + paid }] };
}

const WHEN: Partial<Record<GroupBy, (name: string) => string>> = {
  'Time held': (name) => `Trades held ${name.replace(/^U/, 'u').replace(/^O/, 'o')}`,
  Weekday: (name) => `Trades you opened on a ${name}`,
  'Hour opened': (name) => `Trades you opened between ${name.replace(' to ', ' and ')}`,
};
/** Fewer in a group say nothing about it. */
const GROUP_LEAST = 5;
/** "BTC lost $4,779, ETH made $65." The market that cost most and the one that brought most. */
function markets(trades: readonly RealTrade[]): Finding | null {
  const all = groupsOf(trades, 'Market').sort((a, b) => cmp(a.results.total, b.results.total)),
    [worst, best] = [all[0], all.at(-1)];
  if (!worst?.market || !best?.market || worst === best) return null;
  const say = ({ market, results: r }: TradeGroup): Part[] => [
    { words: `${nameOf(market!)} ${did(r.total)}`, of: { market: market! }, tone: ink(r.total) },
    { words: ` in ${counted(r.count, 'trade')}` },
  ];
  // Beside what the other one moved, some are nothing to speak of.
  const [low, high] = [abs(worst.results.total), abs(best.results.total)];
  const [more, less] = cmp(low, high) >= 0 ? [worst, best] : [best, worst];
  if (cmp(mul(abs(less.results.total), '100', 'half-up'), abs(more.results.total)) < 0)
    return { id: 'markets', parts: [...say(more), { words: '.' }] };
  const joined = up(worst.results.total) === up(best.results.total) ? ' and ' : ', ';
  return { id: 'markets', parts: [...say(worst), { words: joined }, ...say(best), { words: '.' }] };
}

/** When and how long: the group that cost most, and the one that brought most. Where nearly everything stands in one group it tells nothing. */
function standOut(trades: readonly RealTrade[], way: 'worst' | 'best'): (TradeGroup & { by: GroupBy }) | null {
  const all = (Object.keys(WHEN) as GroupBy[])
    .flatMap((by) => groupsOf(trades, by).map((one) => ({ ...one, by })))
    .filter(
      ({ results: r }) => r.count >= GROUP_LEAST && r.count <= trades.length * 0.7 && up(r.total) === (way === 'best') && !isZero(r.total),
    );
  return all.reduce<(typeof all)[number] | null>(
    (most, one) => (most && cmp(abs(most.results.total), abs(one.results.total)) >= 0 ? most : one),
    null,
  );
}
function group(one: TradeGroup & { by: GroupBy }, total: Dec): Finding {
  const { name, by, results: r } = one,
    without = sub(total, r.total);
  return {
    id: `group ${up(r.total) ? 'best' : 'worst'}`,
    parts: [
      {
        words: `${WHEN[by]!(name)} ${did(r.total)}.`,
        of: { only: { by, name } },
        tone: ink(r.total),
      },
      {
        words: ` ${r.won} of ${counted(r.count, 'trade')} won. Without them you would have ${did(without)}.`,
      },
    ],
  };
}

const DAY = 86_400_000;
const span = (ms: number): string => {
  const [n, one] = ms >= 2 * DAY ? [ms / DAY, 'day'] : ms >= 7_200_000 ? [ms / 3_600_000, 'hour'] : [Math.max(1, ms / 60_000), 'minute'];
  return counted(Math.round(n), one);
};

/** The first two are the sentences to read. The rest are what a trader would look for next, and each stands only where the trades show it. */
export function findingsOf(trades: readonly RealTrade[], funded: boolean): Finding[] {
  if (!trades.length) return [];
  const r = tradeResults(trades),
    found: (Finding | null)[] = [sides(trades), costs(costsOf(trades), funded), markets(trades)];
  const worst = standOut(trades, 'worst'),
    best = standOut(trades, 'best');
  if (worst) found.push(group(worst, r.total));
  if (best) found.push(group(best, r.total));
  // A stop at the average loss. Whoever lost more than that passed that price on the way, so these fills alone prove it.
  const past = r.averageLoss === null ? [] : trades.filter((one) => cmp(one.result, r.averageLoss!) < 0);
  if (past.length && r.lost >= GROUP_LEAST) {
    const saved = neg(add('0', ...past.map((one) => sub(one.result, r.averageLoss!))));
    found.push({
      id: 'stop',
      parts: [
        {
          words: `${counted(past.length, 'trade')} lost more than your average loss of ${cash(r.averageLoss!)}.`,
          of: { worst: true },
          tone: 'neg',
        },
        {
          words: ` Closed at that loss, ${past.length === 1 ? 'it' : 'they'} would have cost ${cash(saved)} less, before slippage. Whether a winner first fell that far too, fills don’t say.`,
        },
      ],
    });
  }
  if (r.count >= FEW && r.payoff !== null && cmp(r.winRate!, '0.5') > 0 && cmp(r.payoff, '0.8') < 0)
    found.push({
      id: 'payoff',
      parts: [
        { words: `You win ${share(r.winRate!, '1')} of your trades,`, of: {} },
        { words: ` but an average loss of ${cash(r.averageLoss!)} takes back ${money(div('1', r.payoff, 'half-up'))} average wins.` },
      ],
    });
  if (r.count >= FEW && r.heldWon !== null && r.heldLost !== null && r.heldLost >= 2 * r.heldWon)
    found.push({
      id: 'held',
      parts: [{ words: `You held losing trades for ${span(r.heldLost)} on average, and winners for ${span(r.heldWon)}.` }],
    });
  return found.filter((one) => one !== null);
}

/** From when on none is missing, and why not from earlier. `day` writes a day as the screen does. */
export function sinceOf({ from, coming, olderUnread }: RealPast, day: (at: number) => string): string {
  if (from === null) return '';
  if (coming === 'older') return `So far only since ${day(from)}. Older trades are still being read, and they can turn this round`;
  const why = olderUnread ? '. There are older trades, and they couldn’t be read right now' : ', the oldest trade the exchange lists';
  return `Since ${day(from)}${why}`;
}
/** Null: the funding is in the sums. */
export const unfundedOf = ({ coming, fundingApart }: RealPast): string | null =>
  fundingApart !== null
    ? null
    : coming
      ? 'After fees. Funding is still being read'
      : 'After fees. Funding couldn’t be read, so it is in no figure';
/** What stands in no sum. */
export function besideOf({ cut, open, apart, fundingApart, coinFills }: RealPast): string[] {
  const signed = (v: Dec): string => `${up(v) ? '+' : '−'}${cash(v)}`;
  return [
    open ? `${counted(open, 'trade')} still open` : '',
    cut
      ? `${counted(cut, 'trade')} began before that list or paid a fee that isn’t in dollars, so ${cut === 1 ? 'it isn’t' : 'they aren’t'} counted`
      : '',
    (open || cut) && !isZero(apart) ? `Their fills so far: ${signed(apart)}` : '',
    fundingApart !== null && !isZero(fundingApart) ? `${signed(fundingApart)} funding belongs to no single trade` : '',
    coinFills ? `${counted(coinFills, 'time')} a coin itself was bought or sold, not counted` : '',
  ].filter(Boolean);
}
