/** What the service answers, as the room reads it. No amount is changed or worked out here. */
import type { z } from 'zod';
import { DRAWN, DRAWN_FROM } from '@intafaced/follow-contract/drawn';
import type { DRAWN_LIST, FollowAnswer as Wire, Look } from '@intafaced/follow-contract';
import type { FollowAnswer, FollowDrawn, FollowLook, FollowRow, FollowSoFar, FollowTerms } from '../../plug/follow';

export type Listed = Omit<Look, 'answer'> & {
  readonly short: (Pick<Wire, 'verdict' | 'money' | 'between'> & Partial<Pick<Wire, 'cannot'>> & { readonly few: boolean }) | null;
};

type Drawn = z.infer<(typeof DRAWN_LIST)['output']>;
const at = (instant: string): number => Date.parse(instant);
const when = (instant: string | null): number | null => (instant === null ? null : at(instant));
/** The most the service takes: larger than anybody may trade on the exchange, so nothing is held back. */
const NO_LIMIT = '50';
export const termsOf = ({ money, days, delaySeconds, atStart, mostPerMarket, stop }: Look['terms']): FollowTerms => ({
  money,
  days,
  delaySeconds,
  atStart,
  size: mostPerMarket === NO_LIMIT ? 'theirs' : 'careful',
  stop: stop ?? null,
});
/** As the service takes them. Left out: what it begins with. */
export const askedOf = ({ size, stop, ...terms }: FollowTerms) => ({
  ...terms,
  // With a stop nothing is borrowed, whoever asks.
  ...(size === 'theirs' && stop === null ? { mostPerMarket: NO_LIMIT, mostLeverage: NO_LIMIT } : {}),
  ...(stop === null ? {} : { stop }),
});
const words = (all: readonly { readonly words: string }[]): string[] => all.map((one) => one.words);

const pricesOf = ({ atTheirs, later }: Pick<Wire, 'atTheirs' | 'later'>) => ({
  atTheirs: atTheirs ?? null,
  later: later ? { ...later, from: at(later.from) } : null,
});
export const drawnOf = ({ looks }: Pick<Drawn, 'looks'>): FollowDrawn => ({
  from: DRAWN_FROM,
  of: DRAWN.length,
  lot: DRAWN,
  rows: looks.flatMap(({ readAt, ...one }) => (readAt === null ? [] : [{ ...one, ...pricesOf(one), readAt: at(readAt) }])),
});
export function answerOf(a: Wire, { mostLoss }: Pick<Look['terms'], 'mostLoss'>): FollowAnswer {
  return {
    from: at(a.from),
    until: at(a.until),
    verdict: a.verdict,
    cannot: a.cannot,
    elsewhere: (a.elsewhere ?? []).map((one) => ({ address: one.address, lastTradeAt: at(one.lastTradeAt) })),
    unsure: a.unsure,
    says: a.says,
    money: a.money,
    between: a.between,
    ...pricesOf(a),
    trader: a.trader,
    inBitcoin: a.inBitcoin,
    steps: a.steps,
    left: a.left,
    began: a.began,
    paid: a.paid && { exchange: a.paid.exchangeFees, app: a.paid.appFees, funding: a.paid.funding },
    orders: a.orders,
    fall: a.worstFall === null ? null : { deepest: a.worstFall, atMost: a.worstFallAtMost ?? a.worstFall },
    sharpest: a.sharpest ? { coin: a.sharpest.market, at: at(a.sharpest.at), part: a.sharpest.part } : null,
    stoppedAt: when(a.stoppedAt),
    forcedAt: when(a.forcedAt),
    guessed: a.guessed?.positions ?? 0,
    mostLoss,
    delays: a.delays.map(({ seconds, left, least, gain }) => ({ seconds, between: { least, most: left }, gain })),
    starts: a.starts.map((one) => ({ from: at(one.from), left: one.left, least: one.least, gain: one.gain })),
    few: a.unknown.some((one) => one.what === 'few_trades'),
    enough: a.enough,
    worth: a.worth.map((one) => ({ at: at(one.at), dollars: one.dollars, bitcoin: one.bitcoin ?? null })),
    assumed: words(a.assumed),
    unknown: words(a.unknown),
  };
}
const soFarOf = (s: NonNullable<Look['soFar']>): FollowSoFar => ({
  from: at(s.from),
  trades: s.trades,
  markets: s.markets,
  lastTradeAt: when(s.lastTradeAt),
  trader: s.trader,
  madeSince: at(s.madeSince),
});
/** Its trades are read up to the first part of the whole, the prices up to the second, and then it is worked out (`services/svc-follow/src/looks.ts`). */
const PRICES = { from: 40, until: 95 };
const atOf = (percent: number): 'waits' | 'trades' | 'prices' | 'result' =>
  !percent ? 'waits' : percent < PRICES.from ? 'trades' : percent < PRICES.until ? 'prices' : 'result';

export function lookOf(l: Look): FollowLook {
  return {
    id: l.id,
    address: l.address,
    terms: termsOf(l.terms),
    askedAt: at(l.askedAt),
    readAt: when(l.readAt),
    never: l.notToFollow ?? null,
    ...(l.isDrawn ? { isDrawn: true } : {}),
    state:
      l.state === 'ready' && l.answer
        ? { is: 'ready', answer: answerOf(l.answer, l.terms), anyway: l.soFar && soFarOf(l.soFar) }
        : l.state === 'failed'
          ? { is: 'failed', why: l.why ?? 'Their trading history couldn’t be read. Try again in a few minutes.' }
          : {
              is: 'reading',
              at: atOf(l.progress?.percent ?? 0),
              percent: l.progress?.percent ?? 0,
              before: l.progress?.before ?? 0,
              lately: l.progress?.lately ?? null,
              soFar: l.soFar && soFarOf(l.soFar),
            },
  };
}
export const rowOf = (l: Listed): FollowRow => ({
  id: l.id,
  address: l.address,
  terms: termsOf(l.terms),
  askedAt: at(l.askedAt),
  state: l.state,
  percent: l.progress?.percent ?? 0,
  short: l.short && { verdict: l.short.verdict, between: l.short.between, cannot: l.short.cannot ?? null, few: l.short.few },
  ...(l.isOld ? { isOld: true } : {}),
});
