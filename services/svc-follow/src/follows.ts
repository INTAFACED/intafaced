import {
  withoutBorrowing,
  type Follow,
  type FollowStands,
  type Look,
  type Terms,
  type Wants,
  type WantsAsked,
} from '@intafaced/follow-contract';
import { atStake, decided, holdsStop, isTurn, perDollar, type Copied, type Market } from '@intafaced/follow-sum';
import { abs, formatAmount, mul, parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type postgres from 'postgres';
import { SMALLEST_ORDER } from './answer.js';
import { asksFor, firstOf, isEmptied, keptLive, next, readLive, type Live } from './live.js';
import type { MarketReading, Source } from './source.js';
import type { Sql } from './store.js';
import { marketOf } from './tape.js';

/** Between two readings of the same trader. They come from a line that is open anyway, so one costs nothing. */
const READ_AGAIN_MS = 1_000;
/** An answer rests on a reading no older than this. */
const FRESH_MS = 10_000;
/** Whoever asks waits so long for a new reading, and only this moment when what is known is still new. */
const WAITS_MS = 8_000;
const MOMENT_MS = 250;
/** What the trader holds comes about every five seconds, and is on its way for one. */
const NEW_MS = 7_000;
const READING_MS = 20_000;
/** Beside the delay the person chose: how long after the trader's trade an order that opens or adds may still leave. */
const LASTS_MS = 60_000;
const MARKETS_KEPT_MS = 60 * 60_000;

/** So many one person may have written down in a day. Each one costs a reading every few seconds while it runs. */
const MOST_A_DAY = 20;
/** Whoever trades more often than this is a machine, and by the time a copy arrives the trade is over. */
const TRADES_A_DAY = 300;
const TRADES_TOLD = 200;
const NEVER: ReadonlySet<string> = new Set(['never_used', 'trading_key', 'vault']);

export const OVER_WORDS = {
  emptied: 'They took their money out of this account, so there is nothing left to follow.',
} as const;

/** Nobody can say just now what the trader holds. Whoever asked opens nothing. */
export class Unread extends Error {}
export class NoSuchFollow extends Error {}

interface Row {
  readonly id: string;
  readonly address: string;
  readonly terms: Terms;
  readonly live: unknown;
  readonly over: keyof typeof OVER_WORDS | null;
  readonly place_until: Date;
}
interface Shown {
  readonly look: string;
  readonly verdict: Follow['verdict'];
  readonly few: boolean;
  readonly says: string;
  readonly made_at: Date;
}
interface HeardRow {
  readonly n: number;
  readonly coin: string;
  readonly side: 'buy' | 'sell';
  readonly price: string;
  readonly size: string;
  readonly traded_at: Date;
  readonly heard_at: Date;
  readonly want: string | null;
  readonly why: Follow['trades'][number]['why'];
}
export interface Followed {
  readonly id: string;
  readonly address: string;
  readonly terms: Terms;
  readonly sinceMs: number;
  /** The exchange's number of each trade of theirs since then, by the number it has here, and why it wasn't copied as it was. */
  readonly fills: ReadonlyMap<string, { readonly fill: string; readonly why: HeardRow['why'] }>;
}
/**
 * So many different traders can be followed at once, by everybody together. External: the exchange lets one address listen to ten accounts, so they take
 * turns, and with many more of them a trade would come later than a copy may be (packages/address-reader, `sees each of twenty`). Half of that is
 * enough to begin with.
 */
export const TRADERS_MOST = 10;
/**
 * A copy that has begun keeps its trader's place, also while it rests or while svc-trade is away: it can go on at any moment. It gives it back once
 * svc-trade says that it is over (`letGo`). Should nobody ever say so, it does after a day without a question, and has to find a place again to go on.
 */
const KEEPS_PLACE_MS = 24 * 60 * 60_000;
/** So long there is one for whoever has said yes and hasn't begun. */
const WAITS_FOR_MS = 15 * 60_000;
export const FULL = 'So many traders are followed here right now that a copy of one more would come too late. Try again later.';
const BORROWS = 'This answer still counts with borrowed money. A copy trades with your own money alone, so ask for it again first.';
/** Without the zeros the table fills up with. */
const exact = (text: string): string => formatAmount(parseAmount(text));
/** What of a finished look somebody follows by. */
interface Followable extends Pick<Look, 'id' | 'address' | 'terms'> {
  readonly answer: Pick<NonNullable<Look['answer']>, 'verdict' | 'unknown' | 'says'> | null;
}
/** Whether it rests on so few finished trades that it may be luck. */
export const isFew = ({ answer }: Pick<Followable, 'answer'>): boolean =>
  answer?.unknown.some(({ what }) => what === 'few_trades') ?? false;
const plain = (value: unknown): postgres.JSONValue => JSON.parse(JSON.stringify(value));

/**
 * What somebody who follows a trader should hold this moment. A run in svc-trade asks for it and alone decides, with its own limits, what it sends.
 * Everything that is known stands in the table, so a restart goes on where it was, and the same trade always leads to the same size.
 */
export class Follows {
  private readonly reading = new Map<string, Promise<void>>();
  private readonly readAt = new Map<string, number>();
  private readonly markets = new Map<string, { readonly atMs: number; readonly market: Market | null }>();
  private readonly stopped = new AbortController();

  constructor(
    private readonly options: {
      readonly sql: Sql;
      readonly source: Source;
      /** What every order of theirs pays us, beside the exchange's fee. */
      readonly appFeeBps: Amount;
      readonly warn: (what: string) => void;
      readonly clock?: () => number;
    },
  ) {}

  private now(): number {
    return (this.options.clock ?? Date.now)();
  }

  async stop(): Promise<void> {
    this.stopped.abort();
    await Promise.allSettled(this.reading.values());
  }

  /** Why nobody can follow this trader, whatever the past says. Null: somebody can. */
  static never({ answer, soFar, readAt }: Look): string | null {
    if (answer?.cannot === 'not_here') return 'They trade on markets that can’t be traded here, so a copy of them would do nothing.';
    if (answer?.cannot && NEVER.has(answer.cannot)) return answer.says[0] ?? 'Nobody can follow this address.';
    const daysTo = (from: string, until: string): number => Math.max(1, (Date.parse(until) - Date.parse(from)) / 86_400_000);
    const isTooMany =
      // Of nobody else the exchange tells less than two weeks.
      answer?.cannot === 'too_little_known' ||
      (answer?.orders && answer.orders.sent + answer.orders.tooSmall > TRADES_A_DAY * daysTo(answer.from, answer.until)) ||
      (soFar && readAt && soFar.trades > TRADES_A_DAY * daysTo(soFar.from, readAt));
    return isTooMany ? 'They trade so often that a copy would always come too late. That can’t be followed.' : null;
  }
  /** Why nobody can follow them by this answer. Null: somebody can. */
  static cannot(look: Look): string | null {
    const never = Follows.never(look);
    if (never !== null) return never;
    if (look.terms.atStart === 'join')
      return 'This answer takes over what they hold already. A copy waits for their next trades, so ask for that first.';
    if (look.terms.stop === undefined) return 'This answer counts without a stop. A copy always has one, so ask for that first.';
    // Worked out before copies had only their own money.
    const { mostLeverage, mostPerMarket } = withoutBorrowing(look.terms);
    return mostLeverage === look.terms.mostLeverage && mostPerMarket === look.terms.mostPerMarket ? null : BORROWS;
  }

  /** Whether nobody can be added right now without somebody being seen too late. Whoever is followed already isn't one more. */
  async isFull(address: string, sql: Sql | postgres.TransactionSql = this.options.sql): Promise<boolean> {
    const [now] = await sql<{ others: number; is_there: boolean | null }[]>`
      SELECT count(DISTINCT address)::int AS others, bool_or(address = ${address}) AS is_there FROM follows
      WHERE over IS NULL AND place_until > ${new Date(this.now())}`;
    return !!now && !now.is_there && now.others >= TRADERS_MOST;
  }
  /** One after the other for everybody, so that two at once can't both take the last place. */
  private async oneByOne(tx: postgres.TransactionSql): Promise<void> {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended('follow:traders', 0))`;
  }
  /** Whoever goes on after giving the place back takes one like anybody else, or somebody would be seen too late. */
  private async takesPlace({ id, address, place_until }: Row, forMs: number): Promise<void> {
    if (place_until.getTime() > this.now()) return;
    await this.options.sql.begin(async (tx) => {
      await this.oneByOne(tx);
      if (await this.isFull(address, tx)) throw new Unread(FULL);
      await tx`UPDATE follows SET place_until = ${new Date(this.now() + forMs)} WHERE id = ${id}`;
    });
  }
  /** Its copy is over for good and holds nothing any more, so nobody has to see this trader for it. Said twice it changes nothing. */
  async letGo(id: string): Promise<void> {
    await this.options.sql`UPDATE follows SET place_until = LEAST(place_until, ${new Date(this.now())}) WHERE id = ${id}`;
  }

  /** The same `id` again changes nothing. `different`: it stands for another answer or person. `full`: `isFull`. */
  async make(person: string, id: string, look: Followable): Promise<Follow | 'different' | 'too_many' | 'full'> {
    const { sql } = this.options;
    const { answer } = look;
    if (!answer) throw new Error('a look without an answer can’t be followed');
    const made = await sql.begin(async (tx) => {
      // One after the other for one person, so that two calls at once can't both be the last one.
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`follow:${person}`}, 0))`;
      const [there] = await tx<{ person: string; look: string }[]>`SELECT person, look FROM follows WHERE id = ${id}`;
      if (there) return there.person === person && there.look === look.id;
      const [{ many } = { many: 0 }] = await tx<{ many: number }[]>`
        SELECT count(*)::int AS many FROM follows WHERE person = ${person} AND made_at > now() - interval '1 day'`;
      if (many >= MOST_A_DAY) return 'too_many';
      await this.oneByOne(tx);
      if (await this.isFull(look.address, tx)) return 'full';
      await tx`INSERT INTO follows (id, person, address, look, terms, verdict, few, says, place_until)
        VALUES (${id}, ${person}, ${look.address}, ${look.id}, ${tx.json(plain(look.terms))}, ${answer.verdict}, ${isFew(look)}, ${answer.says[0] ?? ''}, ${new Date(this.now() + WAITS_FOR_MS)})`;
      return true;
    });
    if (made === 'too_many' || made === 'full') return made;
    return (made && (await this.show(person, id))) || 'different';
  }

  /** Null: there is no such one of theirs. */
  async show(person: string, id: string): Promise<Follow | null> {
    const { sql } = this.options;
    const [row] = await sql<(Row & Shown)[]>`SELECT * FROM follows WHERE id = ${id} AND person = ${person}`;
    if (!row) return null;
    const trades = await sql<HeardRow[]>`SELECT * FROM heard WHERE follow = ${id} ORDER BY n DESC LIMIT ${TRADES_TOLD}`;
    return {
      id,
      lookId: row.look,
      address: row.address,
      terms: row.terms,
      verdict: row.verdict,
      madeAt: row.made_at.toISOString(),
      asOf: row.live ? new Date(readLive(row.live).readMs).toISOString() : null,
      over: row.over && { why: row.over, words: OVER_WORDS[row.over] },
      trades: trades.map((one) => ({
        id: `follow:${id}:${one.n}`,
        market: one.coin,
        side: one.side,
        price: exact(one.price),
        size: exact(one.size),
        tradedAt: one.traded_at.toISOString(),
        heardAt: one.heard_at.toISOString(),
        hold: one.want === null ? null : exact(one.want),
        why: one.why,
      })),
    };
  }

  /** What the sum over the same days needs to know of one of theirs. Null: there is no such one, or it hasn't begun. */
  async followed(person: string, id: string): Promise<Followed | null> {
    const { sql } = this.options;
    const [row] = await sql<Row[]>`SELECT id, address, terms, live, over, place_until FROM follows WHERE id = ${id} AND person = ${person}`;
    if (!row?.live) return null;
    const heard = await sql<{ n: number; fill: string; why: HeardRow['why'] }[]>`
      SELECT n, fill, why FROM heard WHERE follow = ${id} AND fill IS NOT NULL`;
    return {
      id,
      address: row.address,
      terms: row.terms,
      sinceMs: readLive(row.live).sinceMs,
      fills: new Map(heard.map(({ n, fill, why }) => [`follow:${id}:${n}`, { fill, why }])),
    };
  }

  /** What a run asks before it begins. */
  async stands(person: string, id: string): Promise<FollowStands> {
    const [row] = await this.options.sql<(Row & Shown)[]>`SELECT * FROM follows WHERE id = ${id} AND person = ${person} AND over IS NULL`;
    if (!row) return { is: 'not_theirs', shown: null };
    await this.takesPlace(row, WAITS_FOR_MS);
    return {
      is: 'may_run',
      shown: { trader: row.address.toLowerCase(), verdict: row.verdict, few: row.few, says: row.says, terms: row.terms },
    };
  }

  async wants({ followId, worth, own, stays, left, held, opened }: WantsAsked): Promise<Wants> {
    const row = await this.row(this.options.sql, followId);
    if (!row) throw new NoSuchFollow();
    if (row.over === null) {
      await this.takesPlace(row, KEEPS_PLACE_MS);
      await this.fresh(row);
    }
    const [size, have] = [new Map(held.map((one) => [one.market, parseAmount(one.size)])), parseAmount(worth)];
    const openedFor = opened && new Map(opened.map((one) => [one.market, one.n]));
    const first = await this.row(this.options.sql, followId);
    const live = first?.live ? readLive(first.live) : null;
    if (!first || !live) throw new Unread('nobody has read this trader yet');
    if (first.over) return this.told(first, live, size);
    if (this.now() - live.readMs > FRESH_MS) throw new Unread('what the trader holds is not known right now');
    const coins = [...live.coins]
      .filter(([coin, one]) => one.want === null || (one.want !== ZERO && !size.get(coin)))
      .map(([coin]) => coin);
    await this.know([...new Set([...coins, ...size.keys()])]);
    return this.options.sql.begin(async (tx) => {
      const locked = await this.row(tx, followId, true);
      if (!locked) throw new NoSuchFollow();
      const known = readLive(locked.live);
      const all = new Map(known.coins);
      const { terms } = locked;
      const rules = {
        money: parseAmount(terms.money),
        share: parseAmount(terms.share),
        mostLeverage: parseAmount(terms.mostLeverage),
        mostPerMarket: parseAmount(terms.mostPerMarket),
        smallestOrder: parseAmount(SMALLEST_ORDER),
        stop: terms.stop === undefined ? null : parseAmount(terms.stop),
        appFeeBps: this.options.appFeeBps,
      };
      // What is meant and not there yet counts as there: two trades of theirs in the same moment don't get the same money twice.
      const meant = new Map(size);
      const dollars = new Map(held.map((one) => [one.market, parseAmount(one.opened)]));
      let room = left === undefined ? null : parseAmount(left);
      const count = (coin: string, one: Copied): void => {
        const [had, want] = [size.get(coin) ?? ZERO, one.want ?? ZERO];
        if (abs(want) <= abs(had) || this.now() >= this.untilMs(one, terms)) return;
        meant.set(coin, want);
        const market = this.markets.get(coin)?.market;
        const { stop, appFeeBps } = rules;
        const more = mul(abs(want) - (isTurn(had, want) ? ZERO : abs(had)), one.price, 'ceil');
        if (market)
          dollars.set(coin, (isTurn(had, want) ? ZERO : (dollars.get(coin) ?? ZERO)) + mul(more, perDollar(rules, market), 'ceil'));
        if (room !== null && stop && market) room -= mul(more, atStake({ stop, appFeeBps }, market), 'ceil');
      };
      for (const [coin, one] of known.coins) if (one.want !== null) count(coin, one);
      for (const [coin, one] of [...known.coins].sort(([, a], [, b]) => a.atMs - b.atMs || a.n - b.n)) {
        // It came in between: nobody has looked yet whether it can be traded here.
        if (one.want === null && !this.markets.has(coin)) throw new Unread('they have just traded in a market nobody has looked at yet');
        const got = decided(
          one,
          this.mine(coin, one, {
            size,
            meant,
            dollars,
            opened: held.find((had) => had.market === coin)?.opened,
            have,
            own: parseAmount(own),
            stays: parseAmount(stays),
            left: room,
            terms,
            openedFor: openedFor && (openedFor.get(coin) ?? null),
          }),
          rules,
        );
        if (got === one) continue;
        count(coin, got);
        all.set(coin, got);
        if (got.n > 0 && got.want !== null)
          // What was meant after a trade stays, also when the copy lost the position later.
          await tx`UPDATE heard SET want = ${formatAmount(got.want)}, why = ${got.why} WHERE follow = ${followId} AND n = ${got.n} AND want IS NULL`;
      }
      const after: Live = { ...known, coins: all };
      await tx`UPDATE follows SET live = ${tx.json(plain(keptLive(after)))} WHERE id = ${followId}`;
      return this.told(locked, after, size);
    });
  }

  private mine(
    coin: string,
    one: Copied,
    {
      size,
      meant,
      dollars,
      opened,
      have,
      own,
      stays,
      left,
      terms,
      openedFor,
    }: {
      readonly size: ReadonlyMap<string, Amount>;
      readonly meant: ReadonlyMap<string, Amount>;
      /** What each of `meant` was opened for, or will be. */
      readonly dollars: ReadonlyMap<string, Amount>;
      /** What `size` was opened for. */
      readonly opened: string | undefined;
      readonly have: Amount;
      readonly own: Amount;
      readonly stays: Amount;
      readonly left: Amount | null;
      readonly terms: Terms;
      readonly openedFor: number | null | undefined;
    },
  ) {
    const market = this.markets.get(coin)?.market ?? null;
    return {
      held: size.get(coin) ?? ZERO,
      opened: opened === undefined ? ZERO : parseAmount(opened),
      have,
      own,
      stays,
      left,
      // Nothing opens where the exchange would close it by force before its stop.
      market: market && holdsStop(market, terms.stop === undefined ? null : parseAmount(terms.stop)) ? market : null,
      mayOpen: this.now() < this.untilMs(one, terms),
      mayStillJoin: this.now() < this.untilMs({ atMs: one.adds?.atMs ?? one.atMs }, terms),
      openedFor,
      others: [...meant].flatMap(([other, held]) => {
        const market = this.markets.get(other)?.market;
        return other === coin || held === ZERO || !market ? [] : [{ worth: dollars.get(other) ?? ZERO, market }];
      }),
    };
  }
  private untilMs({ atMs }: Pick<Copied, 'atMs'>, terms: Terms): number {
    return atMs + terms.delaySeconds * 1_000 + LASTS_MS;
  }

  private told({ id, over, terms }: Row, live: Live, held: ReadonlyMap<string, Amount>): Wants {
    const coins = new Set([
      ...held.keys(),
      ...[...live.coins].filter(([, { want }]) => want !== null && want !== ZERO).map(([coin]) => coin),
    ]);
    return {
      followId: id,
      asOf: new Date(live.readMs).toISOString(),
      wants: [...coins].sort().map((market) => {
        const one = live.coins.get(market);
        return {
          market,
          size: formatAmount(over || !one || one.want === null ? ZERO : one.want),
          id: `follow:${id}:${one?.n ?? 0}`,
          opensUntil: new Date(one ? this.untilMs(one, terms) : 0).toISOString(),
          why: one?.why ?? null,
        };
      }),
      over: over && { why: over, words: OVER_WORDS[over] },
    };
  }

  private async row(sql: Sql | postgres.TransactionSql, id: string, locks = false): Promise<Row | null> {
    const [row] = await sql<
      Row[]
    >`SELECT id, address, terms, live, over, place_until FROM follows WHERE id = ${id} ${locks ? sql`FOR UPDATE` : sql``}`;
    return row ?? null;
  }

  /** A reading that is new enough, or the one that is on its way. */
  private async fresh(row: Row): Promise<void> {
    const { id } = row;
    let reading = this.reading.get(id);
    if (!reading && this.now() - (this.readAt.get(id) ?? 0) >= READ_AGAIN_MS) {
      for (const [one, atMs] of this.readAt) if (this.now() - atMs >= READ_AGAIN_MS) this.readAt.delete(one);
      this.readAt.set(id, this.now());
      reading = this.read(row)
        .catch((error: unknown) =>
          this.options.warn(error instanceof Error ? `a trader could not be read: ${error.message}` : 'a trader could not be read'),
        )
        .finally(() => this.reading.delete(id));
      this.reading.set(id, reading);
    }
    const live = row.live ? readLive(row.live) : null;
    if (!reading) return;
    const waitMs = live && this.now() - live.readMs < NEW_MS ? MOMENT_MS : WAITS_MS;
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([reading, new Promise<void>((go) => (timer = setTimeout(go, waitMs)))]);
    clearTimeout(timer);
  }

  private async read({ id, address }: Row): Promise<void> {
    const { source, sql } = this.options;
    const signal = AbortSignal.any([this.stopped.signal, AbortSignal.timeout(READING_MS)]);
    const now = await source.standing({ address }, signal);
    const before = await this.row(sql, id);
    if (!before) return;
    const live = before.live ? readLive(before.live) : null;
    const wanted = live && asksFor(live);
    const trades = wanted ? await source.trades({ address, ...wanted }, signal) : null;
    await sql.begin(async (tx) => {
      const locked = await this.row(tx, id, true);
      if (!locked || locked.over) return;
      const was = locked.live ? readLive(locked.live) : null;
      // It is asked about, so it keeps its place, unless it was given back while this reading was on its way.
      const placeUntil = locked.place_until.getTime() > this.now() ? new Date(this.now() + KEEPS_PLACE_MS) : locked.place_until;
      // Somebody else has read them meanwhile.
      if (was?.readMs !== live?.readMs) return;
      // A new line can begin a moment behind the old one.
      if (was && now.atMs < was.readMs) return;
      const got = was ? next(was, now, trades) : { live: firstOf(now), heard: [] };
      if ('waits' in got) {
        // Since when they don't fit is written down, so a restart neither gives up sooner nor waits for ever.
        await tx`UPDATE follows SET live = ${tx.json(plain(keptLive(got.waits)))}, place_until = ${placeUntil} WHERE id = ${id}`;
        return;
      }
      for (const { n, fill, coin, side, price, size, atMs, want, why } of got.heard)
        await tx`INSERT INTO heard (follow, n, fill, coin, side, price, size, traded_at, want, why)
          VALUES (${id}, ${n}, ${fill}, ${coin}, ${side}, ${formatAmount(price)}, ${formatAmount(size)}, ${new Date(atMs)}, ${want === null ? null : formatAmount(want)}, ${why})`;
      await tx`UPDATE follows SET live = ${tx.json(plain(keptLive(got.live)))}, place_until = ${placeUntil} WHERE id = ${id}`;
      if (isEmptied(got.live)) await tx`UPDATE follows SET over = 'emptied', over_at = now() WHERE id = ${id}`;
    });
  }

  /** What the exchange takes and wants in these markets. One that can't be followed here is kept as that. */
  private async know(coins: readonly string[]): Promise<void> {
    const missing = coins.filter((coin) => this.now() - (this.markets.get(coin)?.atMs ?? Number.NEGATIVE_INFINITY) > MARKETS_KEPT_MS);
    if (missing.length === 0) return;
    const signal = AbortSignal.any([this.stopped.signal, AbortSignal.timeout(WAITS_MS)]);
    const told = await this.options.source.markets(missing, signal).catch((): readonly MarketReading[] => {
      throw new Unread('what the exchange takes in these markets is not known right now');
    });
    for (const coin of missing) {
      const one = told.find((market) => market.coin === coin);
      this.markets.set(coin, { atMs: this.now(), market: one && !one.gone ? marketOf(one) : null });
    }
  }
}
