import { feesFor, lowerHex, messageOf, Places, type Noted, type NotedWaiting } from '@intafaced/feature-kit';
import { keccak256, type Address, type Hex, type PrivateKeyAccount } from 'viem';
import type { App } from './app.js';
import type { Db } from './db.js';

/** The kill test stops the process here. Only a test sets it. */
export type StopPoint = 'written' | 'sent';
export interface Call {
  readonly to: Address;
  readonly data: Hex;
}
/** Fails once this service doesn't have the turn to send any more. */
export type Still = () => Promise<void>;
/** What is written down about it, before it goes out and afterwards. */
export interface Steps {
  /** The same for each try of the same thing, and for nothing else. */
  readonly what: string;
  readonly still: Still;
  /** False: it must not go out any more. */
  readonly write: (tx: Hex, nonce: bigint) => Promise<boolean>;
  /** The very last question, once it is written down and before anybody has it. False: it stays here, and what was written down is taken back. */
  readonly last?: () => Promise<boolean>;
  /** It lies with the network already and offers enough, so it stays where it is. */
  readonly waits?: () => PromiseLike<unknown>;
  /** `refused`: it would fail right now. `network`: nobody took it from us. */
  readonly fail: (why: 'refused' | 'network') => Promise<unknown>;
}
export class TurnLost extends Error {
  constructor() {
    super('another service of ours may be sending by now');
  }
}

/** Sends in the name of one key of ours. */
export class Sender {
  constructor(
    private readonly app: Pick<App, 'network' | 'log' | 'sql'>,
    readonly account: PrivateKeyAccount,
    private readonly stopAt: (point: StopPoint) => void = () => undefined,
  ) {
    this.places = this.look();
  }

  private places: Places;
  private look = (): Places =>
    new Places(
      this.app.network.client,
      this.account.address,
      () =>
        this.app.sql<
          Noted[]
        >`SELECT tx, nonce::int AS number, what, asked_at AS at FROM handed WHERE runner = ${lowerHex(this.account.address)}`,
    );
  /** A new round: where ours stand is asked anew. `done`: so many of ours stand in blocks that nothing can take back. Null: nobody can say, so nothing is forgotten. */
  async begins(done: bigint | null): Promise<void> {
    this.places = this.look();
    if (done !== null) await this.app.sql`DELETE FROM handed WHERE runner = ${lowerHex(this.account.address)} AND nonce < ${done}`;
  }
  /**
   * One that was given up, or that came too late, and offers less than the network asks for: nobody will raise it, and everything else of ours waits behind
   * it. So its place goes to something that does nothing. Whatever it was can't happen by that number any more.
   */
  async makeWay(since: Date, still: Still): Promise<void> {
    for (const one of await this.places.forsaken(since))
      await this.submit(
        { to: this.account.address, data: '0x' },
        { what: `nothing:${one.number}`, still, write: async () => true, fail: async () => undefined },
        one,
      );
  }

  /**
   * Written down before it goes out. Whatever becomes of it, the next rounds ask the network and not our memory. What lies there already isn't sent again
   * behind itself: it waits, or takes its own place once more with a higher fee. Of the two the network can only ever take one.
   */
  async submit(call: Call, { what, still, write, last, waits, fail }: Steps, instead?: NotedWaiting): Promise<void> {
    const { client, at } = this.app.network;
    const { sql } = this.app;
    await still();
    try {
      const its = instead === undefined ? await this.places.of(what, call) : { one: instead, gives: true };
      const there = its?.one ?? null;
      const [gas, now, nonce] = await Promise.all([
        client.estimateGas({ account: this.account.address, ...call, blockTag: 'latest' }),
        client.estimateFeesPerGas(),
        there?.number ?? client.getTransactionCount({ address: this.account.address, blockTag: 'pending' }),
      ]);
      if (its?.gives === false) {
        await sql`UPDATE handed SET asked_at = now() WHERE tx = ${its.one.tx}`;
        await waits?.();
        return;
      }
      const raw = await this.account.signTransaction({
        type: 'eip1559',
        chainId: at.chainId,
        ...call,
        nonce,
        gas: (gas * 3n) / 2n,
        ...feesFor(now, there),
      });
      // The network may have been slow to answer, and whoever has the turn by now takes the same number.
      await still();
      const tx = keccak256(raw);
      await sql`INSERT INTO handed (tx, runner, nonce, what) VALUES (${tx}, ${lowerHex(this.account.address)}, ${nonce}, ${what})
        ON CONFLICT (tx) DO UPDATE SET asked_at = now()`;
      if (!(await write(tx, BigInt(nonce)))) return;
      this.stopAt('written');
      if (last !== undefined && !(await last())) return;
      await client.sendRawTransaction({ serializedTransaction: raw });
      this.stopAt('sent');
    } catch (err) {
      if (err instanceof TurnLost) throw err;
      this.app.log.warn({ err: messageOf(err).slice(0, 400) }, 'something could not be sent yet');
      const why = /revert/i.test(messageOf(err)) ? 'refused' : 'network';
      if (why === 'refused') this.places.letGo(what);
      // It is tried again soon, so its place stays its own.
      else await sql`UPDATE handed SET asked_at = now() WHERE what = ${what}`.catch(() => undefined);
      await fail(why).catch(() => undefined);
    }
  }
}

/**
 * One service at a time, whoever is first in this round. The lock goes with its connection, so one that dies lets go of it. Whoever has it says so on that
 * connection for as long as it sends, however slow the network is, and one that can't say it any more sends nothing: another one may have begun.
 */
export async function inTurn(app: Pick<App, 'sql'>, what: string, work: (still: Still) => Promise<void>): Promise<void> {
  const silence = 120_000;
  let working: Promise<void> | undefined;
  try {
    await app.sql.begin(async (tx) => {
      await tx.unsafe(`SET LOCAL idle_in_transaction_session_timeout = '${silence}ms'`);
      const [lock] = await tx<{ mine: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtextextended(${`savings:${what}`}, 0)) AS mine`;
      if (lock?.mine) await (working = withTurn(tx, silence, work));
    });
  } finally {
    // The lock can be gone before the work has noticed. The next round waits for it, so that one service never sends side by side with itself.
    await working?.catch(() => undefined);
  }
}
async function withTurn(tx: Db, silence: number, work: (still: Still) => Promise<void>): Promise<void> {
  let lost = false;
  const still = async () => {
    if (!lost) await tx`SELECT 1`.catch(() => (lost = true));
    if (lost) throw new TurnLost();
  };
  const beat = setInterval(() => void still().catch(() => undefined), silence / 6);
  try {
    await work(still);
  } finally {
    clearInterval(beat);
  }
}
