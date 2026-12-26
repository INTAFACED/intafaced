/* oxlint-disable typescript/no-explicit-any -- the exchange answers in open JSON, and a wrong answer is what these tests hand in */
import { answer, arbitrum, explorer, PLAIN } from '../support/answers.js';
import type { Random } from '../support/random.js';
import { DAY, HOUR, paidAt, rateAt, str, type Account } from '../support/trader.js';
import type { Market, Person } from './people.js';

/**
 * Every question the service asks, what the truth is at a moment, and how the answer can lack a part. All of them can also come from a
 * server that is behind, be empty, or not come at all. **A question that is not in this list stops the test:** whoever adds one to the
 * service has to say here what can go wrong with it.
 */
type Json = any;
interface Question {
  /** The answer of a server at this moment. */
  readonly truth: (request: Json, t: number, there: Venue) => Json;
  /** What it says when it has nothing. */
  readonly empty: (whole: Json) => Json;
  /** The same answer with a part missing. */
  readonly part: (whole: Json, random: Random) => Json;
  /** Rows with a time, of one address: they can also come twice, in another order, or with one that does not belong there. */
  readonly rows?: boolean;
}

const none = (): Json => [];
/** One row, two that follow each other, a stretch, the beginning or the end. */
function cut(list: Json[], random: Random): Json[] {
  if (list.length === 0) return list;
  const at = random.whole(0, list.length - 1);
  const [from, count] = random.pick([
    [at, 1],
    [at, 2],
    [at, 2],
    [at, random.whole(1, list.length)],
    [0, at + 1],
    [at, list.length],
  ] as const);
  return [...list.slice(0, from), ...list.slice(from + count)];
}
const without = (field: string) => (whole: Json) => Object.fromEntries(Object.entries(whole).filter(([name]) => name !== field));
const ofPerson = (request: Json, t: number, there: Venue): Json =>
  answer(request, there.account(request.user, t), { ...PLAIN, page: there.page }, []);
const page = { empty: none, part: cut, rows: true } as const;

export const QUESTIONS: Readonly<Record<string, Question>> = {
  exchangeStatus: { truth: (_, t) => ({ time: t, specialStatuses: null }), empty: () => null, part: (whole) => ({ time: whole.time }) },
  spotMeta: {
    truth: ofPerson,
    empty: () => ({ tokens: [], universe: [] }),
    part: (whole, random) =>
      random.pick([
        { ...whole, universe: [] },
        { ...whole, tokens: cut(whole.tokens, random) },
      ]),
  },
  perpDexs: { truth: ofPerson, empty: none, part: cut },
  allPerpMetas: {
    truth: ofPerson,
    empty: none,
    part: (whole, random) =>
      random.chance(0.4)
        ? cut(whole, random)
        : whole.map((perps: Json, i: number) => (i === random.whole(0, 2) ? { ...perps, universe: cut(perps.universe, random) } : perps)),
  },
  clearinghouseState: {
    truth: ofPerson,
    empty: (whole) => ({ ...whole, marginSummary: { accountValue: '0.0', totalRawUsd: '0.0' }, assetPositions: [] }),
    part: (whole, random) => ({ ...whole, assetPositions: cut(whole.assetPositions, random) }),
  },
  webData2: {
    truth: ofPerson,
    empty: (whole) => ({
      ...whole,
      cumLedger: '0.0',
      totalVaultEquity: '0.0',
      clearinghouseState: { ...whole.clearinghouseState, marginSummary: { accountValue: '0.0', totalRawUsd: '0.0' }, assetPositions: [] },
      spotState: { balances: [] },
    }),
    part: (whole, random) =>
      random.pick([
        without('cumLedger')(whole),
        without('spotState')(whole),
        { ...whole, spotState: { balances: cut(whole.spotState.balances, random) } },
        {
          ...whole,
          clearinghouseState: { ...whole.clearinghouseState, assetPositions: cut(whole.clearinghouseState.assetPositions, random) },
        },
      ]),
  },
  userFees: {
    truth: ofPerson,
    empty: (whole) => ({ ...whole, dailyUserVlm: [] }),
    part: (whole, random) => ({ ...whole, dailyUserVlm: cut(whole.dailyUserVlm, random) }),
  },
  portfolio: {
    truth: ofPerson,
    empty: none,
    part: (whole, random) =>
      random.chance(0.3)
        ? cut(whole, random)
        : whole.map(([span, p]: Json) => {
            const kept = cut([...p.accountValueHistory.keys()], random);
            return [
              span,
              { ...p, accountValueHistory: kept.map((i) => p.accountValueHistory[i]), pnlHistory: kept.map((i) => p.pnlHistory[i]) },
            ];
          }),
  },
  approvedBuilders: { truth: ofPerson, empty: none, part: cut },
  twapHistory: { truth: ofPerson, empty: none, part: cut },
  delegatorHistory: { truth: ofPerson, ...page },
  userFillsByTime: { truth: ofPerson, ...page },
  userTwapSliceFillsByTime: { truth: ofPerson, ...page },
  userFunding: { truth: ofPerson, ...page },
  userNonFundingLedgerUpdates: { truth: ofPerson, ...page },
  /** The same question about somebody on the other side of a transfer. */
  counterpart: {
    truth: (request, t, there) =>
      there.people
        .flatMap((person) => Object.values(person.account(t)?.otherSide ?? {}).flat())
        .filter((l: Json) => l.owner === request.user && l.time >= request.startTime && l.time <= request.endTime)
        .map(({ owner: _owner, ...l }: Json) => l),
    empty: none,
    part: cut,
  },
  candleSnapshot: { truth: (request, t, there) => there.market.candles(request.req.coin, t), empty: none, part: cut },
  fundingHistory: {
    truth: ({ coin, startTime, endTime }, t) => {
      const first = Math.ceil(startTime / HOUR) * HOUR;
      const hours = [...Array(500)].map((_, i) => first + i * HOUR).filter((hour) => hour <= endTime && paidAt(coin, hour) <= t);
      return hours.map((hour) => ({ coin, time: paidAt(coin, hour), fundingRate: str(rateAt(coin, hour)) }));
    },
    empty: none,
    part: cut,
  },
  userDetails: {
    truth: (request, t, there) => explorer(request, there.accounts(t)),
    empty: () => ({ type: 'userDetails', txs: [] }),
    part: (whole, random) => ({ ...whole, txs: cut(whole.txs, random) }),
  },
  eth_getTransactionReceipt: {
    truth: (request, t, there) => arbitrum(request, there.accounts(t)),
    empty: () => ({ result: null }),
    part: (whole, random) => (whole.result === null ? whole : { result: { ...whole.result, logs: cut(whole.result.logs, random) } }),
  },
  eth_getBlockByNumber: {
    truth: (request, t, there) => arbitrum(request, there.accounts(t)),
    empty: () => ({ result: null }),
    part: () => ({}),
  },
  /** A day's file of an app, which comes out some hours after the day. */
  appFile: {
    truth: ({ name }, t, there) => {
      const [, y, m, d] = /\/(\d{4})(\d\d)(\d\d)$/.exec(name)!;
      if (t < Date.UTC(Number(y), Number(m) - 1, Number(d)) + 31 * HOUR) return null;
      return (
        there
          .accounts(t)
          .map((a) => a.appFiles[name])
          .find((text) => text !== undefined) ?? null
      );
    },
    empty: () => null,
    part: (whole, random) => {
      if (whole === null) return whole;
      const [head, ...lines] = String(whole).trim().split('\n');
      return `${[head, ...cut(lines, random)].join('\n')}\n`;
    },
  },
};
export const FAULTS = ['behind by seconds', 'behind by minutes', 'behind by hours', 'empty', 'a part missing', 'no answer'] as const;
const ROW_FAULTS = ['rows twice', 'another order', 'a row of somebody else', 'a row of a new kind'] as const;
type Fault = (typeof FAULTS)[number] | (typeof ROW_FAULTS)[number];

/** How things are at the venue for a while. */
export interface Weather {
  /** How often an answer comes from the slow server, and how far that one is behind. */
  readonly slow: number;
  readonly behindMs: number;
  /** How often something else is wrong with an answer. */
  readonly faults: number;
}
/** What a server knows moves on in steps, which spares us most of the work. */
export const STEP = 30_000;
export const CALM: Weather = { slow: 0, behindMs: 0, faults: 0 };

export class Venue {
  weather: Weather = CALM;
  /** How many rows an answer has at most. A fault is in one answer, so it can be in the second page or a later one. */
  page = PLAIN.page;
  /** Trades that never happened, and that some answer had: whose, and when. */
  readonly invented: { readonly address: string; readonly tid: number; readonly time: number }[] = [];
  /** Rows that happened and that no server has: a hole that stays. */
  hides: (type: string, row: Json, user: string) => boolean = () => false;
  /** A question that is not on the list. */
  unknown: string | null = null;
  /** How often each question met each fault. */
  readonly met: Map<string, number>;
  constructor(
    readonly market: Market,
    readonly people: readonly Person[],
    private readonly random: Random,
    private readonly now: () => number,
    met: Map<string, number>,
  ) {
    this.met = met;
  }
  account(address: string | undefined, t: number): Account | undefined {
    return this.people.find((p) => p.address === String(address).toLowerCase())?.account(t);
  }
  accounts(t: number): Account[] {
    return this.people.flatMap((p) => p.account(t) ?? []);
  }

  private pick(isRows: boolean): Fault | null {
    const { random, weather } = this;
    if (random.chance(weather.slow)) return behind(weather.behindMs);
    return random.chance(weather.faults) ? random.pick(isRows ? [...FAULTS, ...ROW_FAULTS] : FAULTS) : null;
  }

  /** The answer, or `undefined` when there is none. */
  answer(request: Json): Json {
    const { random } = this;
    const type = String(request.type ?? request.method);
    const other = type === 'userNonFundingLedgerUpdates' && !this.people.some((p) => p.address === request.user);
    const name = other ? 'counterpart' : type;
    const question = QUESTIONS[name];
    if (question === undefined) {
      this.unknown = `the service asks "${name}", and nobody has said what can go wrong with that`;
      return undefined;
    }
    const fault = this.pick(question.rows === true);
    this.met.set(`${name}: ${fault ?? 'right'}`, (this.met.get(`${name}: ${fault ?? 'right'}`) ?? 0) + 1);
    if (fault === 'no answer') return undefined;
    const lag =
      fault === behind(this.weather.behindMs) && this.weather.slow > 0
        ? this.weather.behindMs
        : fault === 'behind by seconds'
          ? random.whole(1_000, 59_000)
          : fault === 'behind by minutes'
            ? random.whole(1, 59) * 60_000
            : fault === 'behind by hours'
              ? random.whole(1, 30) * HOUR
              : 0;
    let whole = question.truth(request, name === 'exchangeStatus' ? this.now() - lag : Math.floor((this.now() - lag) / STEP) * STEP, this);
    if (question.rows) whole = whole.filter((row: Json) => !this.hides(name, row, String(request.user).toLowerCase()));
    if (fault === 'empty') return question.empty(whole);
    if (fault === 'a part missing') return question.part(structuredClone(whole), random);
    if (!question.rows || whole.length === 0) return whole;
    const at = random.whole(0, whole.length - 1);
    const copy = structuredClone(whole[at]);
    if (fault === 'rows twice')
      return [...whole.slice(0, at + 1), ...structuredClone(whole.slice(at, at + random.whole(1, 5))), ...whole.slice(at + 1)];
    if (fault === 'another order') return [...whole].sort(() => random.next() - 0.5);
    if (fault === 'a row of somebody else') {
      // At the place of another row, newer than all there is, or older than all there is.
      const roll = random.next();
      const times: number[] = whole.map(timeOf);
      const isDaily = copy.delta?.type === 'funding' && copy.delta.nSamples !== null;
      const moved =
        roll < 0.3
          ? Math.max(...times) + random.whole(1, 600_000)
          : roll < 0.6
            ? Math.min(...times) - (isDaily ? random.whole(1, 20) * DAY : random.whole(1, 20 * DAY))
            : timeOf(copy);
      const own = copy.fill ?? copy;
      if (own.tid !== undefined) {
        own.tid += 77;
        this.invented.push({ address: String(request.user).toLowerCase(), tid: own.tid, time: moved });
      } else if (name === 'delegatorHistory') own.delta = { cDeposit: { amount: `${random.whole(1, 900)}.5` } };
      else if (own.delta.type === 'funding') {
        // At the same moment it would take the place of the right one, and the next answer puts that back.
        if (moved === timeOf(copy)) own.delta.usdc = `${random.whole(1, 90)}.25`;
      } else {
        const [user, destination] = [`0x${'5'.repeat(40)}`, `0x${'6'.repeat(40)}`];
        own.hash = `0x${'9'.repeat(64)}`;
        own.delta = { type: 'internalTransfer', usdc: '300.0', user, destination, fee: '0.0' };
      }
      own.time = moved;
      return [...whole, copy].sort((a: Json, b: Json) => timeOf(a) - timeOf(b));
    }
    if (fault === 'a row of a new kind') {
      const inner = copy.fill ?? copy;
      if (inner.dir !== undefined) inner.dir = 'Settlement';
      else if (inner.delta.type !== undefined && inner.delta.type !== 'funding') inner.delta.type = 'somethingNew';
      return whole.map((row: Json, i: number) => (i === at ? copy : row));
    }
    return whole;
  }
}
const timeOf = (row: Json): number => row.time ?? row.fill.time;
const behind = (ms: number): Fault => (ms < 60_000 ? 'behind by seconds' : ms < HOUR ? 'behind by minutes' : 'behind by hours');
export const MIDNIGHT = (t: number): number => Math.floor(t / DAY) * DAY;
