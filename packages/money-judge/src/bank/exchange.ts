import { createHash, randomUUID } from 'node:crypto';
import type { PretendNetwork } from './around.js';
import { dollars, type Somebody } from './people.js';
import { door, yes, type Door } from './wires.js';

/** One withdrawal that somebody signed at the exchange for one week. */
export interface Attempt {
  readonly nonce: string;
  readonly cents: bigint;
  readonly owner: string;
  /** What the exchange's own book says of it. */
  state: 'on_its_way' | 'done' | 'refused';
  tx: string | null;
}
/** Dollars on the network, on their way to somebody's Spending. */
export interface Arrival {
  readonly tx: string;
  readonly cents: bigint;
  /** Somebody heard that the bank has it. */
  took: boolean | null;
}
interface Gain {
  readonly at: number;
  readonly owner: string;
  readonly cents: bigint;
}
/** What somebody has at the practice exchange. */
export class Trades {
  readonly wallets: readonly string[];
  readonly gains: Gain[] = [];
  /** By the name that the bank gives the week. */
  readonly weeks = new Map<string, Attempt[]>();
  constructor(readonly who: Somebody) {
    this.wallets = [1, 2].map((n) => `0x${createHash('sha256').update(`${who.id} ${n}`).digest('hex').slice(24)}`);
  }
  net(from: number, to: number, owner?: string): bigint {
    return this.gains
      .filter((one) => one.at >= from && one.at < to && (owner === undefined || owner === one.owner))
      .reduce((sum, { cents }) => sum + cents, 0n);
  }
  get attempts(): readonly Attempt[] {
    return [...this.weeks.values()].flat();
  }
  /** Of a whole week, as the exchange tells the bank. */
  stateOf(week: string): 'none' | Attempt['state'] {
    const all = (this.weeks.get(week) ?? []).map(({ state }) => state);
    return (['done', 'on_its_way', 'refused'] as const).find((one) => all.includes(one)) ?? 'none';
  }
}
const FEE = 100n;
const signed = (cents: bigint): string => (cents < 0n ? `-${dollars(-cents)}` : dollars(cents));

/** The practice exchange: what people earn there, what they take out, and what the bank may read of it. It keeps its book, and only its answers get lost. */
export class Exchange {
  readonly all: ReadonlyMap<string, Trades>;
  private constructor(
    people: readonly Somebody[],
    private readonly network: PretendNetwork,
  ) {
    this.all = new Map(people.map((who) => [who.id, new Trades(who)]));
  }
  static async open(
    people: readonly Somebody[],
    network: PretendNetwork,
    listens: { isHeard(): boolean },
  ): Promise<{ readonly exchange: Exchange; readonly door: Door }> {
    const exchange = new Exchange(people, network);
    const opened = await door(({ path }) => {
      const said = exchange.answers(new URL(path, 'http://exchange').searchParams);
      return Promise.resolve(listens.isHeard() ? said : null);
    });
    return { exchange, door: opened };
  }
  of(who: Somebody): Trades {
    const one = this.all.get(who.id);
    if (one === undefined) throw new Error(`${who.name} isn’t at the exchange`);
    return one;
  }
  private answers(asked: URLSearchParams): { status: number; text: string } {
    const mine = this.all.get(asked.get('userId') ?? '');
    if (mine === undefined) return { status: 400, text: JSON.stringify({ code: 'trade.bad_request' }) };
    const week = asked.get('payday');
    if (week !== null) {
      const done = (mine.weeks.get(week) ?? []).find(({ state }) => state === 'done');
      const proof = done && {
        userId: mine.who.id,
        moveKey: week,
        owner: done.owner,
        nonce: done.nonce,
        amount: dollars(done.cents),
        destination: this.network.placeOf(mine.who.id),
        txHash: done.tx,
      };
      return yes({ proof: proof ?? null, state: mine.stateOf(week) });
    }
    const [from, to] = [Date.parse(asked.get('since') ?? ''), Date.parse(asked.get('until') ?? new Date().toISOString())];
    const asOf = new Date().toISOString();
    return yes({
      ...(asked.get('basis') === 'net' ? { basis: 'net' } : {}),
      venueId: 'intafaced-practice',
      asset: 'USDC',
      since: new Date(from).toISOString(),
      until: new Date(to).toISOString(),
      asOf,
      realised: signed(mine.net(from, to)),
      trades: mine.gains.filter((one) => one.at >= from && one.at < to).length,
      accounts: mine.wallets.map((owner) => ({ owner, realised: signed(mine.net(from, to, owner)), asOf })),
    });
  }
  /** They sign a withdrawal for that week. The exchange keeps one dollar of it. */
  takesOut(who: Somebody, week: string, { cents, owner }: { readonly cents: bigint; readonly owner: string }): Attempt {
    const mine = this.of(who);
    const one: Attempt = { nonce: randomUUID(), cents, owner, state: 'on_its_way', tx: null };
    mine.weeks.set(week, [...(mine.weeks.get(week) ?? []), one]);
    return one;
  }
  /** The exchange pays it out on the network, or gives it back. */
  ends(who: Somebody, one: Attempt, pays: boolean): Arrival | null {
    one.state = pays ? 'done' : 'refused';
    if (!pays) return null;
    const { tx } = this.network.sends(this.network.placeOf(who.id), one.cents - FEE);
    one.tx = tx;
    return { tx, cents: one.cents - FEE, took: null };
  }
}
