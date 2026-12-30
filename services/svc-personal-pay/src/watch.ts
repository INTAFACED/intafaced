import { setTimeout as sleep } from 'node:timers/promises';
import { lowerHex, messageOf } from '@intafaced/feature-kit';
import { claimCall, giveBackCall, openCall, takeBackCall } from '@intafaced/personal-pay-vault';
import { keccak256, type Address, type Hex, type PrivateKeyAccount } from 'viem';
import type { App } from './app.js';
import type { Head, Network, Trace } from './network.js';
import { linkTermsOf, termsOf, type LinkRow, type PaymentRow } from './rows.js';

/** The kill test stops the process here. Only a test sets it. */
export type StopPoint = 'written' | 'sent';
interface Call {
  readonly to: Address;
  readonly data: Hex;
}
/** Read side by side, so that one round stays short. */
const AT_ONCE = 100;

/**
 * Looks at the network again and again, writes down what it says, and sends what is signed. Everything is read anew each time, so a block that the
 * network takes back takes with it what we said about it. Only what lies in a block that nothing can take back is written down for good.
 */
export class Watch {
  private going = true;
  /** Something in this round couldn't go out because of us or the network, and not because of whoever signed it. */
  private stuck = false;
  private round: Promise<void> = Promise.resolve();
  constructor(
    private readonly app: App,
    private readonly relayer: PrivateKeyAccount | null,
    private readonly stopAt: (point: StopPoint) => void = () => undefined,
  ) {}

  start(): void {
    this.round = this.run();
  }
  async stop(): Promise<void> {
    this.going = false;
    await this.round;
  }
  private async run(): Promise<void> {
    const { app } = this;
    while (this.going) {
      try {
        await this.look();
      } catch (err) {
        app.log.warn({ err: messageOf(err) }, 'the network could not be read');
      }
      await sleep(app.settings.PERSONAL_PAY_POLL_MS);
    }
  }

  /** One round. */
  async look(): Promise<void> {
    const { app } = this;
    const head = await app.network.head();
    const asked = Date.now();
    await this.lookAtPayments(head);
    await this.lookAtLinks(head);
    // Only once everything was read: until then nobody is told anything newer.
    app.head = head;
    app.sawAt = asked;
    await this.send(head);
  }

  private async lookAtPayments(head: Head): Promise<void> {
    const { sql, network, log } = this.app;
    const open = await sql<PaymentRow[]>`SELECT * FROM payments WHERE outcome IS NULL ORDER BY signature IS NULL, created_at LIMIT 5000`;
    // Also what nobody has signed here: whoever pays has the words, and can send the payment without us.
    await sideBySide(open, async (p) => {
      try {
        const now = await network.paymentAt(termsOf(p), head);
        if (now === null) {
          // Unused in the newest block, and too late for any block that could still come.
          const outcome = p.valid_before <= head.finalTime ? (p.stop_asked_at === null ? 'missed' : 'stopped') : null;
          if (p.seen !== null || outcome !== null)
            await sql`
              UPDATE payments SET seen = NULL, seen_tx = NULL, seen_block = NULL, seen_block_hash = NULL, sent_at = NULL, outcome = ${outcome}
              WHERE id = ${p.id} AND outcome IS NULL`;
          return;
        }
        const { is, trace } = now;
        const outcome = this.forGood(p, trace, { head, same: p.seen === is }) ? is : null;
        if (p.seen !== is || p.seen_block_hash !== trace.blockHash || outcome !== null)
          await sql`
            UPDATE payments SET seen = ${is}, seen_tx = ${trace.tx}, seen_block = ${trace.block}, seen_block_hash = ${trace.blockHash},
              problem = NULL, outcome = ${outcome} WHERE id = ${p.id} AND outcome IS NULL`;
      } catch (err) {
        // The others go on. This one stays as it was, and nothing about it is said to be over.
        log.warn({ err: messageOf(err), payment: p.id }, 'a payment could not be read');
      }
    });
  }
  /** Seen the same way in an earlier round too, in a block that nothing can take back. */
  private forGood(was: { readonly seen_block_hash: Hex | null }, trace: Trace, { head, same }: { head: Head; same: boolean }): boolean {
    return same && was.seen_block_hash === trace.blockHash && trace.block <= head.finalBlock;
  }

  private async lookAtLinks(head: Head): Promise<void> {
    const { sql, network, log } = this.app;
    const open = await sql<LinkRow[]>`SELECT * FROM links WHERE outcome IS NULL ORDER BY signature IS NULL, created_at LIMIT 5000`;
    await sideBySide(open, async (l) => {
      if (!this.app.links && l.put_in_before > head.finalTime) return;
      try {
        const { is, to, trace } = await network.linkAt({ sender: l.from_wallet, id: l.link_id }, head);
        if (is === 'none' || trace === null) {
          const outcome = l.put_in_before <= head.finalTime ? 'missed' : null;
          if (l.seen !== null || outcome !== null)
            await sql`UPDATE links SET seen = NULL, seen_to = NULL, seen_tx = NULL, seen_block = NULL, seen_block_hash = NULL, sent_at = NULL, outcome = ${outcome}
              WHERE id = ${l.id} AND outcome IS NULL`;
          return;
        }
        const outcome = is !== 'open' && this.forGood(l, trace, { head, same: l.seen === is }) ? is : null;
        if (l.seen !== is || l.seen_block_hash !== trace.blockHash || outcome !== null)
          await sql`
            UPDATE links SET seen = ${is}, seen_to = ${to}, seen_tx = ${trace.tx}, seen_block = ${trace.block}, seen_block_hash = ${trace.blockHash},
              problem = NULL, outcome = ${outcome} WHERE id = ${l.id} AND outcome IS NULL`;
      } catch (err) {
        log.warn({ err: messageOf(err), link: l.id }, 'a link could not be read');
      }
    });
  }

  /**
   * One service at a time, whoever is first in this round. The lock goes with its connection, so one that dies lets go of it, and one that nobody hears
   * from any more loses it after two minutes.
   */
  private async send(head: Head): Promise<void> {
    const { app, relayer } = this;
    if (relayer === null) return;
    await app.sql.begin(async (tx) => {
      await tx`SET LOCAL idle_in_transaction_session_timeout = '120s'`;
      const [lock] = await tx<{ mine: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtextextended('personal-pay:sending', 0)) AS mine`;
      if (lock?.mine) await this.sendAll(head, relayer);
      else app.sends = 'on';
    });
  }
  /**
   * Sends what is signed, one after the other. Sending twice is harmless: the token takes each number once and the contract pays each link once, so the
   * worst that a crash at any point costs is a fee.
   */
  private async sendAll(head: Head, relayer: PrivateKeyAccount): Promise<void> {
    const { app } = this;
    const { sql, network } = app;
    const retry = app.settings.PERSONAL_PAY_RETRY_SECONDS;
    const due = sql`(sent_at IS NULL OR sent_at < now() - ${retry} * interval '1 second')`;
    this.stuck = false;
    if (!app.links) await this.makeVault(relayer);
    const payments = await sql<PaymentRow[]>`
      SELECT * FROM payments WHERE outcome IS NULL AND seen IS NULL AND signature IS NOT NULL AND valid_before > ${head.time} AND ${due}
        AND (stop_signature IS NOT NULL OR valid_after < ${head.time}) ORDER BY signed_at LIMIT 50`;
    for (const p of payments) {
      const stops = p.stop_signature;
      const data =
        stops !== null ? network.stopCall(termsOf(p), stops) : p.signature === null ? null : network.payCall(termsOf(p), p.signature);
      if (data === null) continue;
      await this.submit(
        relayer,
        { to: network.at.token, data },
        {
          // Never a payment that was stopped a moment ago: this row says so before anything goes out.
          write: async (tx) =>
            (
              await sql`UPDATE payments SET sent_tx = ${tx}, sent_at = now(), problem = NULL
            WHERE id = ${p.id} AND outcome IS NULL AND (stop_asked_at IS NOT NULL) = ${stops !== null} RETURNING id`
            ).length === 1,
          fail: async (why) => {
            const problem = stops === null && (await network.balance(p.from_wallet)) < BigInt(p.units) ? 'money' : why;
            await sql`UPDATE payments SET sent_at = now(), problem = ${problem} WHERE id = ${p.id} AND outcome IS NULL`;
          },
        },
      );
    }
    const links = await sql<LinkRow[]>`
      SELECT * FROM links WHERE outcome IS NULL AND signature IS NOT NULL AND (seen IS NULL OR seen = 'open') AND ${due} ORDER BY signed_at LIMIT 50`;
    for (const l of links) {
      const what = linkCall(network, l, head);
      if (what === null) continue;
      const back = l.back_signature !== null;
      await this.submit(relayer, what, {
        // Never one that was taken back a moment ago.
        write: async (tx) =>
          (
            await sql`UPDATE links SET sent_tx = ${tx}, sent_at = now(), problem = NULL
            WHERE id = ${l.id} AND outcome IS NULL AND (back_signature IS NOT NULL) = ${back} RETURNING id`
          ).length === 1,
        fail: async (why) => {
          const problem = l.seen === null && !back && (await network.balance(l.from_wallet)) < BigInt(l.units) ? 'money' : why;
          await sql`UPDATE links SET sent_at = now(), problem = ${problem} WHERE id = ${l.id} AND outcome IS NULL`;
        },
      });
    }
    app.sends = this.stuck ? 'waiting' : 'on';
  }

  /** Written down before it goes out. Whatever becomes of it, the next rounds ask the network and not our memory. */
  private async submit(
    relayer: PrivateKeyAccount,
    call: Call,
    { write, fail }: { write: (tx: Hex) => Promise<boolean>; fail: (why: string) => Promise<void> },
  ): Promise<void> {
    const { app } = this;
    const { client, at } = app.network;
    try {
      const [gas, fees, nonce] = await Promise.all([
        client.estimateGas({ account: relayer.address, ...call }),
        client.estimateFeesPerGas(),
        client.getTransactionCount({ address: relayer.address, blockTag: 'pending' }),
      ]);
      const raw = await relayer.signTransaction({
        type: 'eip1559',
        chainId: at.chainId,
        to: call.to,
        data: call.data,
        nonce,
        gas: (gas * 3n) / 2n,
        maxFeePerGas: fees.maxFeePerGas * 2n,
        maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
      });
      if (!(await write(keccak256(raw)))) return;
      this.stopAt('written');
      await client.sendRawTransaction({ serializedTransaction: raw });
      this.stopAt('sent');
    } catch (err) {
      const refused = /revert/i.test(messageOf(err));
      if (!refused) this.stuck = true;
      app.log.warn({ err: messageOf(err).slice(0, 300) }, 'something could not be sent yet');
      await fail(refused ? 'refused' : 'network').catch(() => undefined);
    }
  }

  /** The contract for links can only have one address, and anybody may put it there. The first to need it does. */
  private async makeVault(relayer: PrivateKeyAccount): Promise<void> {
    const { app } = this;
    if (await app.network.hasVault()) {
      app.links = true;
      return;
    }
    const { to, data } = app.network.vaultMaking();
    await this.submit(relayer, { to, data }, { write: async () => true, fail: async () => undefined });
  }
}

async function sideBySide<T>(all: readonly T[], work: (one: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < all.length; i += AT_ONCE) await Promise.all(all.slice(i, i + AT_ONCE).map(work));
}

/** What a link needs next. Once its time is over it goes back by itself, whoever was first with its key. */
export function linkCall(network: Network, l: LinkRow, { time }: Head): Call | null {
  const vault = (data: Hex): Call => ({ to: network.vault, data });
  if (l.seen === null) {
    // From then on the token takes neither.
    if (time >= l.put_in_before) return null;
    // Taken back, and the network took back the block it had gone in with, or it never went in: nobody may put it in now, and we don't.
    if (l.back_signature !== null)
      return l.cancel_signature === null
        ? null
        : { to: network.at.token, data: network.stopCall({ from: l.from_wallet, nonce: l.link_id }, l.cancel_signature) };
    return l.signature === null ? null : vault(openCall(linkTermsOf(l), l.put_in_before, l.signature));
  }
  if (time >= l.expires) return vault(giveBackCall(l.link_id));
  if (l.back_signature !== null) return vault(takeBackCall(l.link_id, l.back_signature));
  return l.collect_to !== null && l.collect_signature !== null
    ? vault(claimCall(l.link_id, lowerHex(l.collect_to), l.collect_signature))
    : null;
}
