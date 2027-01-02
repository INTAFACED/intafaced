import type { NoteCode } from '@intafaced/payout-desk-contract';
import { keccak256, type Address, type Hex, type PrivateKeyAccount } from 'viem';
import type { App } from '../app.js';
import { askAgain } from '../domain/approvals.js';
import { mayGo } from '../room/held.js';
import { settle } from '../domain/settle.js';
import { stopPoint } from '../stop-point.js';
import { one, transact, type Db } from '../store/db.js';
import type { Trouble } from './chain.js';
import { DAY, readCursor } from './cursor.js';
import { CHAIN } from './network.js';
import { accountSent } from './proof.js';
import { sure, lowerHex } from '@intafaced/feature-kit';

/**
 * Submits approved payouts and pays the gas. It decides nothing: `decide` says what is wanted, and that is asked again in the same
 * database transaction in which anything is about to be sent, a first time, once more or with a higher fee.
 *
 * A firm's wallet may be a contract that runs code of its own while we check, so a job may fail, hang or cost in any way its owner
 * likes. Hence: every job is handled on its own, with a time limit and a wait after every failure; each firm has one place at a time;
 * and what we spend is capped per transaction, per firm and day, and per day.
 */

const RESEND_SECONDS = 15;
const EMPTY_GAS = 21_000n;
/** After so many failures on the chain, although the check before said it would work, we stop paying for it. */
const MOST_FAILURES = 5;
const MAX_RETRY_SECONDS = 300;
/** How long the checks of one job may take. */
const CHECK_MS = 8_000;
/** Jobs handled at the same time. One for each firm. */
const PLACES = 40;
/** Account numbers looked after in one round. The lowest first: nothing later can land before them. */
const NUMBERS = 50;
/** How often the relayer's own balance is looked at when there is nothing to send. */
const LOOK_MS = 30_000;

interface Job {
  id: string;
  payout_id: string;
  version: number;
  firm_id: string;
  data: Hex;
}
interface OpenTx {
  tx_hash: Hex;
  job_id: string;
  empty: boolean;
  relayer: Address;
  relayer_nonce: bigint;
  raw: Hex;
  gas: bigint;
  max_fee: string;
  priority_fee: string;
  age: number;
  since_sent: number | null;
  status: 'open' | 'mined';
}
interface Fees {
  readonly maxFee: bigint;
  readonly priority: bigint;
}
/** Why we do not send something although the contract would take it. The firm can still submit it itself. */
type Limit = 'relay_failed_too_often' | 'relay_too_much_gas' | 'relay_firm_limit' | 'relay_day_limit' | 'relay_busy' | 'relay_out_of_gas';

interface Spent {
  /** What open transactions can still cost. */
  open: bigint;
  all: bigint;
  firm: bigint;
}
/**
 * What we spent in the last 24 hours, in wei. A fee is paid when its transaction lands, so its day begins with that block, however long ago
 * it was written down or sent: the relayer can have been off in between. One that can still land counts now, with all it can cost, and so does
 * one that seems to be replaced until that is final. Of several with one account number only one can land, so one counts.
 */
export async function spent(db: Db, firmId: string | null): Promise<Spent> {
  const [row] = await db<Record<keyof Spent, string>[]>`
    SELECT coalesce(sum(most) FILTER (WHERE open), 0)::text AS open, coalesce(sum(most) FILTER (WHERE recent), 0)::text AS all,
      coalesce(sum(most) FILTER (WHERE recent AND firm_id = ${firmId}), 0)::text AS firm
    FROM (
      SELECT j.firm_id, bool_or(t.status = 'open') AS open,
        bool_or(t.block_number IS NULL AND NOT t.settled OR t.landed_at > c.head_time - ${DAY}) AS recent,
        max(CASE WHEN t.status = 'open' OR (t.status = 'replaced' AND NOT t.settled) THEN t.gas::numeric * t.max_fee
          WHEN t.status = 'replaced' THEN 0 ELSE t.cost END) AS most
      FROM relay_status t JOIN relay_jobs j ON j.id = t.job_id CROSS JOIN scan_cursor c
      WHERE NOT t.settled OR t.landed_at > c.head_time - ${DAY}
      GROUP BY t.relayer, t.relayer_nonce, j.id, j.firm_id
    ) x`;
  return { open: BigInt(sure(row).open), all: BigInt(sure(row).all), firm: BigInt(sure(row).firm) };
}

const within = async <T>(ms: number, work: Promise<T>): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
};

/** A quarter more, which every node takes in place of the old one, or what is asked now if that is higher. */
const more = (old: bigint, now: bigint): bigint => ((old * 5n) / 4n + 1n > now ? (old * 5n) / 4n + 1n : now);

export class Relayer {
  /** By firm. */
  private readonly busy = new Map<string, Promise<void>>();
  private lastLook = 0;

  constructor(
    private readonly app: App,
    private readonly account: PrivateKeyAccount,
  ) {}

  private get address(): Address {
    return lowerHex(this.account.address);
  }

  /**
   * The number of our next transaction, or null when none may be sent. The account is ours alone, so our own list decides: the one after
   * our last, or the first when there is none. The chain only has to agree, with a proof, at the newest block of our line. When it has
   * more than we have, another program sends from the account. Its numbers and ours would get in each other's way, so nothing new is sent
   * until a person has given us an account of our own.
   */
  private async nextNumber(): Promise<bigint | null> {
    const { app } = this;
    const head = app.lines.now?.head;
    const sent = head ? await accountSent(app, this.address, head) : null;
    if (sent === null) return null;
    await app.sql`INSERT INTO relayer_accounts (address, first) VALUES (${this.address}, ${sent}) ON CONFLICT DO NOTHING`;
    const next = await this.own(app.sql);
    if (sent > next !== app.relayerShared) {
      app.relayerShared = sent > next;
      app.log.warn(
        { relayer: this.address, sent: sent.toString(), ours: next.toString() },
        app.relayerShared
          ? "payout_desk.relayer_account_shared: another program sends from the relayer's account. Nothing new is sent. Give this service an account of its own"
          : "the relayer's account is ours alone again",
      );
    }
    return app.relayerShared ? null : next;
  }
  private async own(db: Db): Promise<bigint> {
    const rows = await db<{ next: bigint }[]>`
      SELECT coalesce((SELECT max(relayer_nonce) + 1 FROM relay_transactions WHERE relayer = ${this.address}), first) AS next
      FROM relayer_accounts WHERE address = ${this.address}`;
    return one(rows, 'the relayer account').next;
  }

  /** Waits for the jobs that are being handled. */
  async idle(): Promise<void> {
    await Promise.all(this.busy.values());
  }

  async tick(): Promise<void> {
    // Nothing is sent on an old picture of the chain, and nothing at all once it did what it must never do.
    if (!this.app.synced || this.app.stopped !== null) return;
    const open = await this.app.sql<OpenTx[]>`
      SELECT *, extract(epoch FROM now() - created_at)::float8 AS age, extract(epoch FROM now() - sent_at)::float8 AS since_sent
      FROM relay_status WHERE NOT settled AND status IN ('open', 'mined') ORDER BY relayer_nonce, max_fee, created_at`;
    const numbers = new Map<string, OpenTx[]>();
    for (const t of open) numbers.set(`${t.relayer}:${t.relayer_nonce}`, [...(numbers.get(`${t.relayer}:${t.relayer_nonce}`) ?? []), t]);
    const waiting = [...numbers.values()].filter((same) => same.every((t) => t.status === 'open')).slice(0, NUMBERS);
    const due = await this.dueJobs();
    if (waiting.length === 0 && due.length === 0 && Date.now() - this.lastLook < LOOK_MS) return;
    this.lastLook = Date.now();

    const [next, fees, balance, used] = await Promise.all([
      this.nextNumber(),
      this.fees(),
      this.app.chain.client.getBalance({ address: this.account.address }),
      spent(this.app.sql, null),
    ]);
    // Measured against what one ordinary payout costs. A large one is measured again when its own cost is known.
    const ordinary = 1_000_000n * fees.maxFee;
    const state = this.app.relayerShared
      ? 'account_shared'
      : balance < ordinary
        ? 'out_of_gas'
        : this.app.settings.relayLimits.perDay - used.all < ordinary
          ? 'limit_reached'
          : 'on';
    if (state !== this.app.relayer)
      this.app.log.warn({ relayer: this.address, state }, 'the relayer changed state; firms can always submit themselves');
    this.app.relayer = state;

    await Promise.all(
      waiting.map((same) => this.alone(`transaction ${sure(same[0]).relayer_nonce}`, () => this.keepGoing(same, fees, balance))),
    );
    if (state !== 'on' || next === null) return;
    for (const job of due)
      this.busy.set(
        job.firm_id,
        this.alone(`job ${job.id}`, () => this.handle(job, fees, balance)).finally(() => this.busy.delete(job.firm_id)),
      );
  }

  /** What goes wrong in one place is logged there and stops nothing else. */
  private async alone(what: string, work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (err) {
      this.app.log.warn({ what, err: String(err).slice(0, 300) }, 'a part of the relay round failed; it is tried again');
    }
  }

  /**
   * THE GATE. Every broadcast comes through here first: under the locks that every other sender and every new fact about this payout
   * need as well, it has the state worked out once more and asks whether this is still wanted, and whether we still pay for it.
   */
  private async gate(tx: Db, { job, cost, balance }: { job: Job; cost: bigint; balance: bigint }): Promise<'yes' | 'unwanted' | Limit> {
    // One at a time, so no two transactions get the same account number or spend the same money.
    await tx`SELECT 1 FROM relayer_accounts ORDER BY address FOR UPDATE`;
    // Another server can be in the middle of a long round. Then a payment may stand in a block that is not read yet.
    if (!(await readCursor(tx))?.whole) throw new Error('our picture of the chain is not whole right now');
    await settle(this.app, tx, { ids: [job.payout_id] });
    // An older list has a job of its own, and only the job of the newest one can be wanted.
    const [now] = await tx<{ wanted: boolean }[]>`
      SELECT j.wanted AND p.version = j.version AS wanted FROM relay_jobs j JOIN payouts p ON p.id = j.payout_id WHERE j.id = ${job.id}`;
    if (!now?.wanted) return 'unwanted';
    if (cost === 0n) return 'yes';
    const limits = this.app.settings.relayLimits;
    const used = await spent(tx, job.firm_id);
    if (used.firm + cost > limits.perFirmPerDay) return 'relay_firm_limit';
    if (used.all + cost > limits.perDay) return 'relay_day_limit';
    if (cost > balance) return 'relay_out_of_gas';
    return used.open + cost > balance ? 'relay_busy' : 'yes';
  }

  // ---- new transactions

  /** One job of each firm. Those that never failed come first, so any number of hopeless ones cannot hold up a good one. */
  private async dueJobs(): Promise<Job[]> {
    const free = PLACES - this.busy.size;
    if (free <= 0) return [];
    return this.app.sql<Job[]>`
      SELECT id, payout_id, version, firm_id, data FROM (
        SELECT DISTINCT ON (firm_id) * FROM relay_jobs j
        WHERE wanted AND next_try_at <= now() AND firm_id <> ALL(${[...this.busy.keys()]}::uuid[])
          AND EXISTS (SELECT 1 FROM payouts p WHERE p.id = j.payout_id AND p.version = j.version)
          AND NOT EXISTS (SELECT 1 FROM relay_status t WHERE t.job_id = j.id AND NOT t.empty AND t.status IN ('open', 'mined'))
        ORDER BY firm_id, tries, next_try_at
      ) one ORDER BY tries, next_try_at LIMIT ${free}`;
  }

  private async handle(job: Job, fees: Fees, balance: bigint): Promise<void> {
    let checked: Awaited<ReturnType<Relayer['check']>> | 'network_did_not_answer';
    try {
      checked = await within(CHECK_MS, this.check(job));
    } catch (err) {
      this.app.log.warn({ job: job.id, err: String(err).slice(0, 300) }, 'a relay job could not be checked; it waits its turn');
      checked = 'network_did_not_answer';
    }
    if (checked === 'signature_no_longer_valid' && (await askAgain(this.app, job.payout_id, job.version))) return;
    if (typeof checked === 'string') return transact(this.app.sql, (tx) => this.later(tx, job, checked));
    const { gas } = checked;
    const may = await this.mayGo(job);
    if (may === 'waits') return transact(this.app.sql, (tx) => this.later(tx, job, 'payments_wait'));
    // Withdrawn by now, so the gate would refuse it as well.
    if (may === 'frozen') return;
    const signed = await transact(this.app.sql, async (tx) => {
      const answer = await this.gate(tx, { job, cost: gas * fees.maxFee, balance });
      if (answer === 'unwanted') return null;
      if (answer !== 'yes') {
        await this.later(tx, job, answer);
        return null;
      }
      const [already] = await tx`
        SELECT 1 FROM relay_status WHERE job_id = ${job.id} AND NOT empty AND status IN ('open', 'mined')`;
      if (already) return null;
      const made = await this.store(tx, { jobId: job.id, nonce: await this.own(tx), data: job.data, gas, fees });
      await tx`UPDATE relay_jobs SET refusal = NULL WHERE id = ${job.id}`;
      await settle(this.app, tx, { ids: [job.payout_id] });
      return made;
    });
    if (signed === null) return;
    stopPoint('relay.stored');
    await this.send(signed.hash, signed.raw);
  }

  /** In the app the accounts of whoever signed have a say until the last moment. At an address of its own there are none. */
  private async mayGo(job: Job): Promise<'yes' | 'waits' | 'frozen'> {
    const { app } = this;
    return app.room === null ? 'yes' : mayGo(app, app.room, { payoutId: job.payout_id, version: job.version, firmId: job.firm_id });
  }

  /** Asks the chain what would happen, as this account and with no more gas than we would pay for. */
  private async check(job: Job): Promise<Exclude<Trouble, 'too_much_gas'> | Limit | { gas: bigint }> {
    const { chain, settings } = this.app;
    const { maxGas } = settings.relayLimits;
    const failed = await this.app.sql`SELECT 1 FROM relay_status WHERE job_id = ${job.id} AND NOT empty AND status = 'reverted'`;
    if (failed.length >= MOST_FAILURES) return 'relay_failed_too_often';
    const outcome = await chain.simulate(job.data, this.address, maxGas);
    if (outcome !== 'ok') return outcome === 'too_much_gas' ? 'relay_too_much_gas' : outcome;
    const gas = await chain.estimate(job.data, this.address, maxGas);
    if (typeof gas === 'string') return gas === 'too_much_gas' ? 'relay_too_much_gas' : gas;
    const roomy = (gas * 23n) / 20n;
    return { gas: roomy < maxGas ? roomy : maxGas };
  }

  /** Tries again later, waiting longer each time, until the approval ends. Says why on the payout, for the firm to see. */
  private async later(tx: Db, job: Job, why: NoteCode): Promise<void> {
    await tx`SELECT 1 FROM payouts WHERE id = ${job.payout_id} FOR UPDATE`;
    await tx`
      UPDATE relay_jobs SET refusal = ${why}, tries = tries + 1,
        next_try_at = now() + least(${this.app.settings.relayRetrySeconds} * power(2, least(tries, 12)), ${MAX_RETRY_SECONDS}) * interval '1 second'
      WHERE id = ${job.id}`;
    await settle(this.app, tx, { ids: [job.payout_id] });
  }

  // ---- transactions that are out

  /**
   * One account number with everything we sent for it, none of which is in a block. What is still wanted is sent again, and after a
   * while with a higher fee. What is not wanted any more gives its number to an empty transaction: without that, every later one would
   * wait behind it. Not held back by the daily limits, for the same reason.
   */
  private async keepGoing(same: readonly OpenTx[], fees: Fees, balance: bigint): Promise<void> {
    const newest = sure(same.at(-1));
    // An account from before the key was changed: we can send its stored bytes again, and sign nothing new.
    const own = newest.relayer === this.address;
    const old = { maxFee: BigInt(newest.max_fee), priority: BigInt(newest.priority_fee) };
    const raised: Fees = { maxFee: more(old.maxFee, fees.maxFee), priority: more(old.priority, fees.priority) };
    // When it asks for ten times what is needed, the network stands still. Raising on would only cost more once it moves again.
    const late = newest.age > this.app.settings.relayBumpSeconds && old.maxFee <= fees.maxFee * 10n;
    const again = newest.since_sent === null || newest.since_sent > RESEND_SECONDS ? { hash: newest.tx_hash, raw: newest.raw } : null;
    if (!newest.empty && this.app.room !== null) {
      const [job] = await this.app.sql<Job[]>`
        SELECT j.* FROM relay_jobs j JOIN payouts p ON p.id = j.payout_id WHERE j.id = ${newest.job_id} AND j.wanted AND p.version = j.version`;
      // Frozen: it isn't wanted any more, so the gate below gives its number to an empty one. Nobody can say: it isn't sent again now.
      // What is over already is not asked about: its number has to become free whatever anybody answers.
      if (job !== undefined && (await this.mayGo(job)) === 'waits') return;
    }
    const next = await transact(this.app.sql, async (tx) => {
      const job = one(await tx<Job[]>`SELECT * FROM relay_jobs WHERE id = ${newest.job_id}`, 'job');
      const wanted = !newest.empty && (await this.gate(tx, { job, cost: 0n, balance })) === 'yes';
      if (wanted || newest.empty ? !late || !own : !own) return wanted || newest.empty ? again : null;
      const [open] = await tx`SELECT 1 FROM relay_status WHERE tx_hash = ${newest.tx_hash} AND status = 'open'`;
      // Another server has put a newer one in its place, or it is in a block by now.
      const [newer] = await tx`
        SELECT 1 FROM relay_transactions WHERE relayer = ${newest.relayer} AND relayer_nonce = ${newest.relayer_nonce} AND max_fee > ${newest.max_fee}`;
      if (!open || newer) return null;
      const made = await this.store(tx, {
        jobId: job.id,
        nonce: newest.relayer_nonce,
        data: wanted ? job.data : null,
        gas: wanted ? newest.gas : EMPTY_GAS,
        fees: raised,
      });
      await settle(this.app, tx, { ids: [job.payout_id] });
      this.app.log.info({ old: newest.tx_hash, now: made.hash, wanted }, 'put another transaction in place of a waiting one');
      return { ...made, raised: true };
    });
    if (next === null) return;
    if ('raised' in next) stopPoint('relay.raised');
    await this.send(next.hash, next.raw);
  }

  private async fees(): Promise<Fees> {
    const [block, tip] = await Promise.all([
      this.app.chain.client.getBlock({ blockTag: 'latest' }),
      this.app.chain.client.estimateMaxPriorityFeePerGas(),
    ]);
    return { maxFee: (block.baseFeePerGas ?? 0n) * 3n + tip, priority: tip };
  }

  /** Signs a transaction and stores its exact bytes. Without `data` it is an empty one, to ourselves. */
  private async store(
    tx: Db,
    { jobId, nonce, data, gas, fees }: { jobId: string; nonce: bigint; data: Hex | null; gas: bigint; fees: Fees },
  ): Promise<{ hash: Hex; raw: Hex }> {
    const raw = await this.account.signTransaction({
      type: 'eip1559',
      chainId: CHAIN.id,
      to: data === null ? this.address : this.app.chain.contract,
      ...(data === null ? {} : { data }),
      nonce: Number(nonce),
      gas,
      maxFeePerGas: fees.maxFee,
      maxPriorityFeePerGas: fees.priority,
    });
    const hash = keccak256(raw);
    await tx`
      INSERT INTO relay_transactions (tx_hash, job_id, relayer, relayer_nonce, raw, gas, max_fee, priority_fee, empty)
      VALUES (${hash}, ${jobId}, ${this.address}, ${nonce}, ${raw}, ${gas}, ${fees.maxFee.toString()}, ${fees.priority.toString()}, ${data === null})`;
    return { hash, raw };
  }

  /** Sends stored bytes. Whatever the node answers, the chain shows what became of them. */
  private async send(hash: Hex, raw: Hex): Promise<void> {
    try {
      await this.app.chain.client.sendRawTransaction({ serializedTransaction: raw });
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      if (!/already known|already imported|nonce too low|underpriced/i.test(text)) {
        this.app.log.warn({ hash, err: text.slice(0, 300) }, 'the node did not take a transaction; it is sent again');
        return;
      }
    }
    stopPoint('relay.sent');
    await this.app.sql`UPDATE relay_transactions SET sent_at = now() WHERE tx_hash = ${hash}`;
  }
}
