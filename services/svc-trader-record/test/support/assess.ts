/* oxlint-disable typescript/no-explicit-any -- the exchange answers in open JSON, and a wrong answer is what these tests hand in */
import type { RecordEvent } from '@intafaced/trader-record-contract';
import { withSignedApps } from '../../src/domain/fees.js';
import { describe as describeRecord, type KnownApp } from '../../src/domain/result.js';
import { judgeWith, type Verdict } from '../../src/domain/verdict.js';
import type { OurFee } from '../../src/env.js';
import { parseAmount } from '../../src/money.js';
import { fillRow, fundingRow, ledgerRows, toEvents } from '../../src/store/rows.js';
import type { Reader, Together } from '../../src/venue/client.js';
import { Markets } from '../../src/venue/markets.js';
import { inAppFile } from '../../src/venue/apps.js';
import { bridgeMoves, DayPrices, Lookups, readSigned, readStaking, readTwapOrders } from '../../src/venue/proofs.js';
import { readFills, readFunding, readLedger, readTwapFills } from '../../src/venue/rows.js';
import { takeSnapshot } from '../../src/venue/snapshot.js';
import { answer, arbitrum, explorer, PLAIN } from './answers.js';
import type { Account } from './trader.js';

/** Keeps nothing. */
const noDatabase: any = Object.assign(async () => [], { json: (value: unknown) => value });

/** The first one stays, as in the database. */
function once<T>(rows: readonly T[], key: (row: T) => string): T[] {
  const kept = new Map<string, T>();
  for (const row of rows) if (!kept.has(key(row))) kept.set(key(row), row);
  return [...kept.values()];
}

export interface Assessed {
  readonly verdict: Verdict;
  readonly result: ReturnType<typeof describeRecord>['result'];
  readonly rows: RecordEvent[];
}

/** What the service makes of the venue's answers, without its server and its database: the same reading, judging and describing. */
export async function assess(
  account: Account,
  askedFrom: number | null,
  all: readonly Account[] = [account],
  /** Changes an answer on its way. */
  change: (request: any, whole: unknown) => unknown = (_, whole) => whole,
  /** Moments of trades that the venue has forgotten. */
  forgotten: readonly number[] = [],
  /** Says that all of it is made up, as the service does when it reads at a stand-in. */
  isMadeUp = false,
  /** Null: INTAFACED has set none. */
  ourFee: OurFee | null = { perpBps: parseAmount('3'), spotBps: parseAmount('8') },
  { apps = new Map(), isTestKey = false }: { apps?: ReadonlyMap<string, KnownApp>; isTestKey?: boolean } = {},
): Promise<Assessed> {
  const venue: Reader & Together = {
    // Whoever asks about somebody else must not get this account's list: it would bear itself out.
    info: async (request) =>
      change(
        request,
        answer(
          request,
          all.find((a) => a.address === (request.user ?? account.address)),
          { ...PLAIN, page: Infinity },
          all,
        ),
      ),
    explorer: async (request) => explorer(request, all),
    together: (_, work) => work(venue),
  };
  const { address } = account;
  const markets = await Markets.read(venue);
  const now = await takeSnapshot(venue, markets, address);
  const fills = once(
    [...readFills(account.fills), ...readTwapFills(account.twaps)].map((f, i) => ({
      ...fillRow(address, f, i),
      app: null as string | null,
    })),
    (f) => `${f.tid} ${f.side} ${f.time_ms} ${f.coin}`,
  );
  for (const [key, text] of Object.entries(account.appFiles)) {
    const [app, date] = key.split('/') as [string, string];
    const open = fills.filter(
      (f) => f.app === null && Number(f.app_fee) > 0 && new Date(f.time_ms).toISOString().slice(0, 10).replaceAll('-', '') === date,
    );
    for (const f of inAppFile(text, address, open)) f.app = app;
  }
  const listed = toEvents(address, markets, {
    fills,
    funding: once(
      readFunding(account.funding).map((f) => fundingRow(address, f)),
      (f) => `${f.coin} ${f.time_ms}`,
    ),
    ledger: ledgerRows(address, readLedger(account.ledger)).sort(
      (a, b) => a.time_ms - b.time_ms || (a.entry < b.entry ? -1 : a.entry > b.entry ? 1 : 0),
    ),
  });
  const lookups = new Lookups(noDatabase, venue, { address, shared: new DayPrices() });
  lookups.until = now.at;
  const bridge = Object.entries(account.arbitrum).map(([hash, d]) => {
    const { result } = arbitrum({ method: 'eth_getTransactionReceipt', params: [hash] }, [account]) as {
      result: { logs: Parameters<typeof bridgeMoves>[0] };
    };
    return [hash, { t: d.t, moves: bridgeMoves(result.logs).map((m) => ({ ...m, amount: parseAmount(m.amount) })) }] as const;
  });
  const signed = await readSigned(venue, markets, address);
  const events = withSignedApps(listed, signed.orders);
  const past = events.filter((e) => e.t <= now.at);
  const verdict = await judgeWith(
    {
      address,
      events: past,
      since: events.filter((e) => e.t > now.at),
      now,
      askedFrom,
      label: (coin) => markets.label(coin),
      volumeRule: (coin) => markets.volumeRule(coin),
      priceUnit: (coin) => markets.priceUnit(coin),
      coinUnit: (token) => markets.coinUnit(token),
      route: (token) => markets.route(token),
      proofs: {
        bridge: new Map(bridge),
        signed,
        staking: await readStaking(venue, address),
        twaps: await readTwapOrders(venue, address),
        counterpart: lookups.counterpart,
        prices: lookups.pricesOf,
        rates: lookups.ratesOf,
        close: lookups.close,
        estimate: lookups.estimate,
        isWaiting: lookups.isWaiting,
      },
    },
    (wants) => lookups.find(wants),
  );
  const { result, rows } = describeRecord({
    verdict,
    readAt: now.at,
    askedFrom,
    isMadeUp,
    ourFee,
    apps,
    isTestKey,
    label: (coin) => markets.label(coin),
    isForgotten: (e) => forgotten.includes(e.t),
  });
  return { verdict, result, rows };
}
