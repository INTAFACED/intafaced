/* oxlint-disable typescript/no-explicit-any -- the exchange answers in open JSON, and a wrong answer is what these tests hand in */
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ORDINARY, RARE, PretendVenue, World as PretendWorld, type Mix, type MixName } from '@intafaced/pretend-venue';
import type { RecordEvent, RecordResult } from '@intafaced/trader-record-contract';
import { CENT, formatAmount, mul, parseAmount } from '../../src/money.js';
import { csvOf } from '../../src/files/csv.js';
import { signedBy } from '../../src/files/signed-by.js';
import { arbitrum } from './answers.js';
import { readCsv } from './read-back.js';
import { checkPrinted } from './truth.js';
import { randomOf, type Random } from './random.js';
import { DAY, endOf, HOUR, type Account } from './trader.js';

const BY = signedBy({ label: 'INTAFACED', test: true, keyId: 'TEST-0123456789abcdef' }, 'http://127.0.0.1');

/**
 * Accounts at the pretend venue of `packages/pretend-venue`: one address with several servers behind it, some of them seconds or minutes
 * behind, rows that show up late, answers that break off. It is not of our making, so it does not share our mistakes about the venue.
 *
 * It has perps only, and neither the explorer nor Arbitrum. Those two are answered here, from what really happened.
 */
const START = Date.parse('2026-12-01T00:00:00Z');
const DAYS = 6;
const MICRO = 10n ** 12n;
/** Its afternoon, so a record ends at the midnight before. */
const AFTERNOON = 14 * HOUR;
const MARKETS = ['BTC', 'ETH'] as const;
/** Trades every hour, so that each day has a last price. */
const SOMEBODY = `0x${'5'.repeat(40)}`;

function withCoins(text: string): string {
  const meta = JSON.parse(text);
  const tokens = [...meta.tokens, { name: 'HYPE', index: 150, szDecimals: 2, weiDecimals: 8 }];
  return JSON.stringify({ ...meta, tokens, universe: [{ name: '@107', index: 107, tokens: [150, 0] }] });
}

/** Not one that broke off. */
function isJson(text: string): boolean {
  try {
    return JSON.parse(text) !== null;
  } catch {
    return false;
  }
}

/** Every request comes from this computer, and the clock runs thirty times as fast, so the limit is left to a test of its own. */
export const USUAL: Mix = { ...ORDINARY, isLimited: false };
/** The hard day, without what only makes a test slow: a server that never answers holds a read for 20 seconds, and we do not count weight. */
export const HARD: Mix = { ...RARE, isLimited: false, reads: { ...RARE.reads, hangs: 0, '429': 0 } };

/** The real venue pays funding in millionths of a dollar, and this one to the last digit. */
class Millionths extends PretendWorld {
  override payFunding(coin: string, fundingRate: string): void {
    this.step(() => {
      const [change, time] = [this.change, this.now()];
      this.fundingRates.get(coin)!.push({ change, time, shownAt: time, row: { coin, fundingRate, premium: '0.0', time } });
      for (const account of this.accounts.values()) {
        const held = account.positions.now.get(coin);
        if (held === undefined) continue;
        const exact = (-held.size * this.mark(coin) * BigInt(Math.round(Number(fundingRate) * 1e7))) / 10n ** 25n;
        const paid = (exact / 10n ** 12n) * 10n ** 12n;
        account.cash.set(change, account.cash.now + paid);
        const delta = { type: 'funding', coin, usdc: formatAmount(paid), szi: formatAmount(held.size), fundingRate, nSamples: null };
        account.funding.push({ change, time, shownAt: time + this.late.fundingMs, row: { time, hash: `0x${'0'.repeat(64)}`, delta } });
      }
    });
  }
}

export class ManyServers {
  readonly venue: PretendVenue;
  readonly traders: readonly string[];
  /** Rows of a list that the venue never gives out, though they happened. */
  hides: (type: string, row: any) => boolean = () => false;
  url = '';
  private readonly random: Random;
  private readonly front: Server;
  private readonly prices = { BTC: 60_000, ETH: 3_000 };
  private timer: NodeJS.Timeout | undefined;

  constructor(seed: number, traders: number) {
    this.random = randomOf(seed);
    this.venue = new PretendVenue({ seed, world: new Millionths({ startAt: START, marks: { BTC: '60000', ETH: '3000' } }) });
    this.traders = [...Array(traders)].map((_, i) => `0x${(seed * 1_000 + i).toString(16).padStart(40, 'a')}`);
    this.front = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const body = Buffer.concat(chunks);
        const send = (status: number, value: unknown): void => void res.writeHead(status).end(JSON.stringify(value));
        if (req.url === '/explorer') return send(200, { type: 'userDetails', txs: this.signed(JSON.parse(body.toString()).user) });
        if (req.url === '/arbitrum') return send(200, arbitrum(JSON.parse(body.toString()), this.bridged()));
        if (req.url !== '/info') return send(403, null);
        // It has no staking, and does not know the question. So nobody ever staked anything.
        if (JSON.parse(body.toString()).type === 'delegatorHistory') return send(200, []);
        // Passed on as it is, also when it breaks off.
        const on = request(`${this.venue.url}/info`, { method: 'POST', headers: { 'content-type': 'application/json' } }, (answer) => {
          const parts: Buffer[] = [];
          answer.on('data', (chunk: Buffer) => parts.push(chunk));
          answer.on('error', () => req.socket.destroy());
          answer.on('end', () => {
            let text = Buffer.concat(parts).toString();
            const { type, user } = JSON.parse(body.toString()) as { type: string; user: string };
            const whole = answer.statusCode === 200 && isJson(text);
            if (whole && text.startsWith('[{'))
              text = JSON.stringify((JSON.parse(text) as unknown[]).filter((row) => !this.hides(type, row)));
            // It has no coins, and a list of markets without any pair is not whole.
            if (whole && type === 'spotMeta') text = withCoins(text);
            if (whole && (type === 'userFees' || type === 'portfolio')) text = this.inCents(text, user);
            res.writeHead(answer.statusCode ?? 500, answer.headers['retry-after'] ? { 'retry-after': answer.headers['retry-after'] } : {});
            res.end(text);
          });
        });
        on.on('error', () => req.socket.destroy());
        on.end(body);
      });
    });
  }

  async open(): Promise<void> {
    await this.venue.listen();
    await new Promise<void>((resolve) => this.front.listen(0, '127.0.0.1', resolve));
    this.url = `http://127.0.0.1:${(this.front.address() as AddressInfo).port}`;
  }
  async close(): Promise<void> {
    this.stand();
    await this.venue.close();
    this.front.closeAllConnections();
    this.front.close();
  }

  /** Six days of trading, up to the afternoon of the last. */
  live(): void {
    const { world } = this.venue;
    this.venue.deposit(SOMEBODY, '1000000');
    for (const trader of this.traders) this.venue.deposit(trader, `${this.random.whole(2_000, 50_000)}.${this.random.whole(10, 99)}`);
    const end = START + DAYS * DAY + AFTERNOON;
    while (world.now() < end) {
      // To the full hour, and a little more: the venue pays funding a moment after it.
      world.advance(HOUR - (world.now() % HOUR) + 40);
      this.hour();
      for (let n = this.random.whole(0, 6); n > 0; n--) {
        world.advance(this.random.whole(1, 9 * 60_000));
        this.something();
      }
    }
  }
  private hour(): void {
    for (const coin of MARKETS) {
      this.move(coin);
      this.venue.funding(coin, (this.random.whole(-400, 900) / 10_000_000).toFixed(7));
      this.venue.byHand(SOMEBODY, { coin, size: this.random.chance(0.5) ? '0.01' : '-0.01' });
    }
  }
  private move(coin: (typeof MARKETS)[number]): void {
    this.prices[coin] *= 1 + this.random.whole(-40, 40) / 10_000;
    this.venue.marks({ [coin]: coin === 'BTC' ? this.prices.BTC.toFixed(0) : this.prices.ETH.toFixed(1) });
  }
  /** Something happens in one of the accounts. */
  private something(): void {
    const { random, venue } = this;
    const who = random.pick([...this.traders]);
    const roll = random.next();
    const usdc = `${random.whole(1, 400)}.${random.whole(10, 99)}`;
    if (roll < 0.8) {
      const coin = random.pick([...MARKETS]);
      this.move(coin);
      const size = coin === 'BTC' ? random.whole(1, 60) / 1_000 : random.whole(1, 900) / 1_000;
      const held = Number(venue.truth(who).positions[coin]?.size ?? 0);
      // Often all of it is closed, or turned round.
      const next = held !== 0 && random.chance(0.4) ? -held : random.chance(0.5) ? size : -size;
      venue.byHand(who, { coin, size: next.toFixed(coin === 'BTC' ? 5 : 4) });
    } else if (roll < 0.88) venue.deposit(who, usdc);
    else if (roll < 0.95) venue.money('withdraw', { user: who, usdc: `-${usdc}`, fee: '1', nonce: (venue.world.now() - 240_000) * 1_000 });
    else {
      const other = this.traders.find((t) => t !== who);
      if (other === undefined) return;
      this.pay(who, other, usdc);
    }
  }

  /** One transaction, which both have in their lists. */
  private pay(user: string, destination: string, usdc: string): void {
    const { world } = this.venue;
    world.step(() => {
      const [hash, amount] = [world.hash(), parseAmount(usdc)];
      for (const [who, change] of [
        [user, -amount],
        [destination, amount],
      ] as const) {
        const account = world.account(who);
        account.cash.set(world.change, account.cash.now + change);
        world.addLedger(account, { type: 'internalTransfer', usdc, user, destination, fee: '0.0' }, hash);
      }
    });
  }

  /** From now on somebody reads: things go wrong, and the accounts trade on. A second here is half a minute there, as are our pauses. */
  goOn(mix: MixName | Mix): void {
    this.venue.setMix(mix);
    this.timer ??= setInterval(() => {
      this.venue.world.advance(1_500);
      if (this.random.chance(0.15)) this.something();
    }, 50);
  }
  /** Nothing moves any more, and what happened so far is on every list. */
  stand(): void {
    clearInterval(this.timer);
    this.timer = undefined;
    if (this.venue.world.isManual) this.venue.world.advance(60_000);
    this.venue.calm();
  }

  /**
   * The real venue cuts each trade to whole cents before it adds up what was traded, which was exact on every real account we looked at.
   * This one adds up everything. So its sum is taken as the one of the first so many trades, whichever server gave it.
   */
  private inCents(text: string, user: string): string {
    const answer = JSON.parse(text);
    const fills = (this.venue.world.known(user)?.fills ?? []).map((r) => r.row as any);
    const cut = (stated: string, list: readonly any[]): string => {
      let [exact, cents] = [0n, 0n];
      const wanted = (parseAmount(stated) + 5n * 10n ** 11n) / MICRO;
      for (const f of list) {
        if ((exact + MICRO / 2n) / MICRO === wanted) break;
        const value = mul(parseAmount(f.px), parseAmount(f.sz));
        exact += value;
        cents += (value / CENT) * CENT;
      }
      if ((exact + MICRO / 2n) / MICRO !== wanted) throw new Error(`nobody ever traded ${stated}`);
      return formatAmount(cents);
    };
    if (Array.isArray(answer)) for (const [span, p] of answer) if (span === 'allTime') p.vlm = cut(p.vlm, fills);
    for (const day of answer.dailyUserVlm ?? []) {
      const own = fills.filter((f) => new Date(f.time).toISOString().startsWith(day.date));
      day.userCross = cut(
        day.userCross,
        own.filter((f) => f.crossed),
      );
      day.userAdd = cut(
        day.userAdd,
        own.filter((f) => !f.crossed),
      );
    }
    return JSON.stringify(answer);
  }

  private rows(user: string): any[] {
    return (this.venue.world.known(user)?.ledger ?? []).map((r) => r.row);
  }
  private signed(user: string): any[] {
    return this.rows(user)
      .filter((r) => r.delta.type === 'withdraw')
      .map(({ hash, delta }) => ({
        time: delta.nonce / 1_000 + 900,
        user,
        action: {
          type: 'withdraw3',
          destination: user,
          amount: String(Number((Number(delta.usdc) + 1).toFixed(2))),
          time: delta.nonce / 1_000,
        },
        hash: `0xf${hash.slice(3)}`,
        error: null,
      }))
      .reverse();
  }
  private bridged(): Account[] {
    return this.traders.map((who) => {
      const own = this.rows(who).filter((r) => r.delta.type === 'deposit' || r.delta.type === 'withdraw');
      const entries = own.map(({ time, hash, delta }) => [
        hash,
        { t: time - 5_000, out: delta.type === 'withdraw', who, nonce: delta.nonce ?? 0, amounts: [String(delta.usdc)] },
      ]);
      return { address: who, arbitrum: Object.fromEntries(entries) } as Account;
    });
  }

  /** What in this record is not what really happened. */
  differs(who: string, result: RecordResult, rows: readonly RecordEvent[]): string[] {
    const { world } = this.venue;
    const wrong: string[] = [];
    const readAt = Date.parse(result.readAt);
    const end = endOf(readAt);
    if (Date.parse(result.to) !== end) wrong.push(`ends at ${result.to}`);
    if (result.completeness !== 'complete') wrong.push(`is ${result.completeness}`);
    const account = world.known(who)!;
    const past = <T extends { time: number }>(list: readonly T[]): T[] => list.filter((r) => r.time < end);
    const cents = (value: number | string): number => Math.round(Number(value) * 1e4) / 1e4;
    const sum = (list: readonly any[]): number => list.reduce((total, x) => total + Number(x), 0);
    const same = (what: string, ours: string | null | undefined, real: number): void => {
      if (Math.abs(Number(ours) - real) > 0.00005) wrong.push(`${what}: ${ours} and not ${cents(real)}`);
    };

    const fills = past(account.fills).map((r) => r.row as any);
    const told = rows
      .filter((r) => r.type === 'trade')
      .map((r) => `${r.tradeId} ${Number(r.size)} ${Number(r.price)} ${Number(r.venueFee)}`);
    const real = fills.map((f) => `${f.tid} ${Number(f.sz)} ${Number(f.px)} ${Number(f.fee)}`);
    if (JSON.stringify([...told].sort()) !== JSON.stringify([...real].sort()))
      wrong.push(`${told.length} trades and not these ${real.length}`);
    const moves = past(account.ledger).map((r) => (r.row as any).delta);
    const listed = rows.filter((r) => !['trade', 'funding', 'opening'].includes(r.type));
    if (listed.length !== moves.length) wrong.push(`${listed.length} transfers and not ${moves.length}`);
    const comesIn = (m: any): boolean => m.type === 'deposit' || m.destination === who;
    const [dollars, ...coins] = result.totals.accounts;
    if (coins.length > 0) wrong.push('coins that nobody ever had');
    const line = (name: string): string => dollars!.lines.find((l) => l.line === name)?.amount ?? '0';
    same('paid in', line('paid_in'), sum(moves.filter(comesIn).map((m) => m.usdc)));
    const out = moves.filter((m) => !comesIn(m));
    same('paid out', line('paid_out'), -sum(out.map((m) => m.usdc)));
    same('transfer fees', line('transfer_fees'), -sum(out.map((m) => m.fee ?? 0)));
    same('funding', line('funding'), sum(past(account.funding).map((r) => (r.row as any).delta.usdc)));
    same('fees', line('perps_venue_fees'), -sum(fills.map((f) => f.fee)));
    same('closed result', line('perps_closed'), sum(fills.map((f) => f.closedPnl)));
    // The money in the account at that moment, without what its open positions had won: the venue's own books.
    const cash = Number(account.cash.at(world.changeAt(end - 1))) / 1e18;
    same('money at the end', dollars!.end, cash);
    wrong.push(...checkPrinted(readCsv(csvOf(who, { result: { ...result, events: rows.length }, rows, by: BY }).toString()), result));
    return wrong;
  }
}
