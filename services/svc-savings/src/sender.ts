import { messageOf } from '@intafaced/feature-kit';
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
  readonly still: Still;
  /** False: it must not go out any more. */
  readonly write: (tx: Hex, nonce: bigint) => Promise<boolean>;
  /** The very last question, once it is written down and before anybody has it. False: it stays here, and what was written down is taken back. */
  readonly last?: () => Promise<boolean>;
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
  ) {}

  /** Written down before it goes out. Whatever becomes of it, the next rounds ask the network and not our memory. */
  async submit(call: Call, { still, write, last, fail }: Steps): Promise<void> {
    const { client, at } = this.app.network;
    await still();
    try {
      const [gas, fees, nonce] = await Promise.all([
        client.estimateGas({ account: this.account.address, ...call, blockTag: 'latest' }),
        client.estimateFeesPerGas(),
        client.getTransactionCount({ address: this.account.address, blockTag: 'pending' }),
      ]);
      const raw = await this.account.signTransaction({
        type: 'eip1559',
        chainId: at.chainId,
        ...call,
        nonce,
        gas: (gas * 3n) / 2n,
        maxFeePerGas: fees.maxFeePerGas * 2n,
        maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
      });
      // The network may have been slow to answer, and whoever has the turn by now takes the same number.
      await still();
      if (!(await write(keccak256(raw), BigInt(nonce)))) return;
      this.stopAt('written');
      if (last !== undefined && !(await last())) return;
      await client.sendRawTransaction({ serializedTransaction: raw });
      this.stopAt('sent');
    } catch (err) {
      if (err instanceof TurnLost) throw err;
      this.app.log.warn({ err: messageOf(err).slice(0, 400) }, 'something could not be sent yet');
      await fail(/revert/i.test(messageOf(err)) ? 'refused' : 'network').catch(() => undefined);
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
