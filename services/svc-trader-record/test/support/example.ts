import type { RecordEvent, RecordResult } from '@intafaced/trader-record-contract';
import { csvOf } from '../../src/files/csv.js';
import { EXAMPLE_URL } from '../../src/files/example.js';
import { pdfOf } from '../../src/files/pdf.js';
import { seal, sha256, type Signer } from '../../src/files/sign.js';
import { signedBy } from '../../src/files/signed-by.js';
import { assess } from './assess.js';
import { DAY, HOUR, MARKETS, num, SPOT, str, Trader } from './trader.js';

/**
 * The example on the first page: a trader who does not exist, read, judged and described by the service's own code. The files in `example/` come
 * from here, see `scripts/example.ts`. The same at every run, but for the signature.
 */
const NOW = Date.parse('2026-12-26T15:45:00Z');
const TODAY = Math.floor(NOW / DAY) * DAY;
const MINUTE = 60_000;
MARKETS.SOL = { szDecimals: 2, unit: num('0.0001') };
MARKETS.HYPE = { szDecimals: 2, unit: num('0.0001') };

const HARBOR = '0x3b7e0c51d2a94f68b01c7ad3e95f2684c0d1a7f2';
const QUILL = '0xa94c17e05bd2386f41e9ca70d85b63f2017e4dc8';
const APPS = new Map(
  [
    { address: HARBOR, name: 'Harbor' },
    { address: QUILL, name: 'Quill' },
  ].map((app) => [app.address, { ...app, source: 'a made-up list' }]),
);

const dice = (seed: number) => (): number => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};
/** Where a price ends, its decimals, how far it goes, and a number of its own. */
const PRICES: Record<string, readonly [end: number, digits: number, wide: number, seed: number]> = {
  BTC: [48_900, 1, 0.16, 11],
  ETH: [2_140, 2, 0.24, 23],
  SOL: [118.4, 3, 0.34, 37],
  HYPE: [31.2, 3, 0.4, 53],
  // The same coin where coins are bought.
  [SPOT]: [31.2, 3, 0.4, 53],
};
const COINS = ['BTC', 'ETH', 'SOL', 'HYPE'] as const;
const DIGITS: Record<string, number> = { BTC: 5, ETH: 4, SOL: 2, HYPE: 2 };
/** A slow way with faster ones on it. */
const wave = (seed: number, x: number): number => {
  const i = Math.floor(x);
  const [from, to] = [i, i + 1].map((n) => dice(seed * 7_919 + n * 104_729)() - 0.5) as [number, number];
  const f = x - i;
  return from + (to - from) * f * f * (3 - 2 * f);
};
const priceAt = (coin: string, t: number): number => {
  const [end, , wide, seed] = PRICES[coin]!;
  const way = (at: number): number =>
    wide * wave(seed, at / (19 * DAY)) +
    wide * 0.36 * wave(seed + 1, at / (3.1 * DAY)) +
    wide * 0.13 * wave(seed + 2, at / (7 * HOUR)) +
    wide * 0.03 * wave(seed + 3, at / (22 * MINUTE));
  return end * Math.exp(way(t) - way(NOW));
};
const text = (coin: string, t: number): string => str(num(priceAt(coin, t).toFixed(PRICES[coin]![1])));

interface Life {
  readonly address: string;
  readonly seed: number;
  readonly days: number;
  readonly paidIn: string;
  readonly trades: number;
  readonly size: readonly [number, number];
  /** How often they are right. */
  readonly luck: number;
}
type Plan = { readonly t: number; readonly run: (who: Trader) => void }[];
function live({ address, seed, days, paidIn, trades, size, luck }: Life, more: Plan = []): Trader {
  const next = dice(seed);
  const who = new Trader(address.slice(2), NOW, (coin, t) => num(text(coin, t)));
  const begin = TODAY - days * DAY;
  who.deposit(begin + 9 * HOUR + 14 * MINUTE, paidIn);
  const plan: Plan = [...more];
  const free: Record<string, number> = { BTC: 0, ETH: 0, SOL: 0, HYPE: 0 };
  let t = begin + 11 * HOUR;
  for (let n = 0; n < trades * 1.4 && t < TODAY - 5 * HOUR;) {
    const coin = COINS[Math.floor(next() * COINS.length)]!;
    t += (next() < 0.24 ? 2 : 0.16) * DAY * (0.4 + next() * 1.5) * (110 / trades) * (days / 140) * 3.1;
    if (free[coin]! > t) continue;
    const held = Math.min((0.4 + next() * next() * 44) * HOUR, Math.max(HOUR / 2, TODAY - 3 * HOUR - t));
    const inAt = Math.floor(t) + Math.floor(next() * 50_000) + 137;
    const outAt = Math.floor(inAt + held);
    const goesUp = priceAt(coin, outAt) > priceAt(coin, inAt);
    const isLong = next() < luck ? goesUp : !goesUp;
    const worth = size[0] + next() * (size[1] - size[0]);
    const whole = (worth / priceAt(coin, inAt)).toFixed(DIGITS[coin]);
    const half = (Number(whole) * (0.4 + next() * 0.2)).toFixed(DIGITS[coin]);
    const trade = (at: number, buys: boolean, amount: string): void => {
      const roll = next();
      const app = roll < 0.09 ? {} : at < Date.parse('2026-10-09') ? { app: HARBOR, appBps: '10' } : { app: QUILL, appBps: '5' };
      const crossed = next() < 0.72;
      plan.push({ t: at, run: (w) => w.trade(at, coin, buys ? 'B' : 'A', text(coin, at), str(num(amount)), { crossed, ...app }) });
      n++;
    };
    trade(inAt, isLong, whole);
    if (next() < 0.32) {
      trade(inAt + Math.floor(held * 0.6), !isLong, half);
      trade(outAt, !isLong, str(num(whole) - num(half)));
    } else trade(outAt, !isLong, whole);
    free[coin] = outAt + 20 * MINUTE;
  }
  for (const step of plan.filter((p) => p.t < NOW).sort((a, b) => a.t - b.t)) step.run(who);
  return who;
}
const at = (iso: string, run: (who: Trader, t: number) => void): Plan[number] => ({
  t: Date.parse(iso),
  run: (who) => run(who, Date.parse(iso)),
});

export interface Example {
  readonly address: string;
  readonly result: Omit<RecordResult, 'signedBy' | 'files' | 'overviews' | 'noFile'>;
  readonly rows: RecordEvent[];
}
/** One whose record is signed. */
export async function signedExample(seed = 4): Promise<Example> {
  const life = live(
    {
      address: '0x9f3e61c7a25d4b08e1f7430ab8d6c92e57a4d07a',
      seed,
      days: 140,
      paidIn: '6000',
      trades: 118,
      size: [1_400, 7_600],
      luck: 0.6,
    },
    [
      {
        t: TODAY - 9 * HOUR,
        run: (who) => who.trade(TODAY - 9 * HOUR, 'HYPE', 'B', text('HYPE', TODAY - 9 * HOUR), '64.5', { app: QUILL, appBps: '5' }),
      },
      at('2026-09-21T08:12:31Z', (who, t) => who.deposit(t, '1500')),
      at('2026-11-17T17:40:09Z', (who, t) => who.withdraw(t, '900')),
      // So small that its fees are parts of a cent.
      at('2026-12-02T07:21:12Z', (who, t) => who.trade(t, 'BTC', 'B', text('BTC', t), '0.00001')),
      at('2026-12-02T07:22:12Z', (who, t) => who.trade(t, 'BTC', 'A', text('BTC', t), '0.00001')),
    ],
  );
  return described(life, (account) => account);
}
/** And one in whose list a trade is missing, so it is not. */
export async function unsignedExample(): Promise<Example> {
  const life = live({
    address: '0x2ad9f0467b1ec8350d94a7c1e6b20f58394c61e5',
    seed: 9,
    days: 74,
    paidIn: '4200',
    trades: 64,
    size: [900, 4_200],
    luck: 0.56,
  });
  return described(life, (account) => ({ ...account, fills: account.fills.filter((_, i) => i !== 31) }));
}
type Whole = ReturnType<Trader['account']>;
async function described(life: Trader, change: (account: Whole) => Whole): Promise<Example> {
  const account = change(life.account());
  const { result, rows } = await assess(account, null, [account], undefined, [], true, null, { apps: APPS, isTestKey: true });
  return { address: account.address, result: { ...result, events: rows.length }, rows };
}

/** Every file but for its signature. */
export function bodiesOf(
  { address, result, rows }: Example,
  key: Pick<Signer, 'label' | 'test' | 'keyId'> | null,
  csvSha256: string | null,
) {
  const by = key && signedBy(key, EXAMPLE_URL);
  return { by, csv: csvOf(address, { result, rows, by }), pdf: () => pdfOf(address, { result, rows, csvSha256, by, isPacked: false }) };
}
/** What stands in `example/`. */
export async function exampleFiles(signer: Signer): Promise<Record<string, Buffer>> {
  const [signed, unsigned] = [await signedExample(), await unsignedExample()];
  if (!signed.result.signable || unsigned.result.signable) throw new Error('the example has another end than it should');
  const csv = seal(bodiesOf(signed, signer, null).csv, 'csv', signer);
  const { by, pdf: made } = bodiesOf(signed, signer, sha256(csv));
  const body = made();
  const pdf = seal(body, 'pdf', signer);
  const files = Object.entries({ csv, pdf } as const).map(([format, bytes]) => ({
    format,
    sha256: sha256(bytes),
    bytes: bytes.length,
    keyId: signer.keyId,
  }));
  const record = {
    id: '00000000-0000-4000-8000-000000000000',
    address: signed.address,
    state: 'ready',
    followed: false,
    followedSince: null,
    deletedBy: 'key',
    progress: { step: 'ready', trades: 0, funding: 0, transfers: 0, readTo: null, minutesLeft: null, isBesideOthers: false },
    failure: null,
    result: { ...signed.result, signedBy: by?.says ?? null, files, overviews: [], noFile: null },
  };
  const { privateKey: _, ...key } = signer;
  return {
    'record.json': Buffer.from(`${JSON.stringify({ record, events: signed.rows })}\n`),
    'signed.csv': csv,
    'signed.pdf.signature': pdf.subarray(body.length),
    'overview.csv': bodiesOf(unsigned, null, null).csv,
    'key.json': Buffer.from(`${JSON.stringify(key)}\n`),
  };
}
