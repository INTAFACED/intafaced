import { randomUUID } from 'node:crypto';
import { parseAmount } from '@intafaced/money-math';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Address, Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import type { App } from '../../src/app.js';
import { digestOf } from '../../src/chain/chain.js';
import { authorizationNonce, firmTypedData, listHash, payCall } from '../../src/chain/desk.js';
import { Lines } from '../../src/chain/line.js';
import { Relayer, spent } from '../../src/chain/relayer.js';
import type { Chain } from '../../src/chain/chain.js';
import { readChain, searchMissing } from '../../src/chain/scanner.js';
import { approve, toSign } from '../../src/domain/approvals.js';
import { firmById, type KeyHolder } from '../../src/domain/firms.js';
import {
  changeList,
  createPayout,
  linesOf,
  requestApproval,
  retryReturned,
  takeUp,
  versionOf,
  withdraw,
  type PayoutRow,
} from '../../src/domain/payouts.js';
import { Refusal } from '../../src/errors.js';
import { sha256 } from '../../src/ids.js';
import { toTokenUnits } from '../../src/money.js';
import type { Sql } from '../../src/store/db.js';
import { addressOf, FINAL_AFTER, signed, SimChain } from '../support/sim-chain.js';
import { simApp, simDatabase, simFirm } from '../support/sim-desk.js';

/**
 * Random sequences with everything real but the chain: the lists, the approvals, `decide`, `settle`, the scanner, the relayer and the
 * database. A server that dies is a database transaction that is thrown away, or one that is stored and nothing after it happens.
 * Judged only by who got money on the chain.
 *
 *   SEQUENCES=2000 SEED=1 npx vitest run --config vitest.sim.config.ts
 */
const SEQUENCES = Number(process.env.SEQUENCES ?? 200);
const FIRST_SEED = Number(process.env.SEED ?? 1);
const STEPS = 40;
const APPROVAL_SECONDS = 600;
const seen: Record<string, number> = {};
const count = (what: string, n = 1): void => {
  seen[what] = (seen[what] ?? 0) + n;
};

/** So many sequences run side by side, each with a database to itself: most of the time one only waits for its database. */
const LANES = 4;
const lanes: Awaited<ReturnType<typeof simDatabase>>[] = [];
beforeAll(async () => {
  for (let i = 0; i < LANES; i++) lanes.push(await simDatabase());
});
afterAll(async () => {
  process.stdout.write(`\nWhat happened in seeds ${FIRST_SEED} to ${FIRST_SEED + SEQUENCES - 1}:\n`);
  for (const [what, n] of Object.entries(seen).sort()) process.stdout.write(`  ${String(n).padStart(7)}  ${what}\n`);
  for (const { stop } of lanes) await stop();
});

/** mulberry32: small, and the same numbers for the same seed everywhere. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}
/** The server died here. */
class Died extends Error {}
/** The same database, whose transactions die with a certain chance: before they are stored, or right after. */
function mortal(sql: Sql, chance: () => 'before' | 'after' | null): Sql {
  return new Proxy(sql, {
    get: (target, name) =>
      name !== 'begin'
        ? Reflect.get(target, name)
        : async (options: string, work: (tx: unknown) => Promise<unknown>) => {
            const when = chance();
            const result = await target.begin(options, async (tx) => {
              const done = await work(tx);
              if (when === 'before') throw new Died('before it was stored');
              return done;
            });
            if (when === 'after') throw new Died('after it was stored');
            return result;
          },
  });
}

interface Debt {
  reference: string;
  units: bigint;
  addresses: Address[];
}
const text = (units: bigint) => `${units / 1_000_000n}.${String(units % 1_000_000n).padStart(6, '0')}`;

class Sequence {
  readonly log: string[] = [];
  private readonly next: () => number;
  private readonly chain: SimChain;
  private readonly app: App;
  private relayer: Relayer;
  private readonly account: PrivateKeyAccount;
  private readonly firm: Address;
  private readonly second: Address | null;
  private holder!: KeyHolder;
  private readonly debts: Debt[];
  private readonly kept: Hex[] = [];
  private people = 0;
  private relays = true;
  private mortality = 0;
  /** The steps are done, and the chain changes no more. */
  private calm = false;
  /** A round is under way. */
  private looking = false;
  /** As on Base: five blocks a second, a node that takes 150 or 600 ms for an answer, and the main loop goes on every two seconds during a search. */
  private readonly likeBase: boolean;
  private searching = false;
  private clock = 0;
  /** Payouts that the node's logs leave out for good, unless they are asked for that very one. */
  private readonly holes = new Map<Hex, boolean>();
  /** Blocks that do not all take the same time. Not before the first round: it wants a final block that is old enough. */
  private pace: (() => bigint) | null = null;

  constructor(
    readonly seed: number,
    private readonly sql: Sql,
  ) {
    this.likeBase = seed % 8 === 2;
    this.next = random(seed);
    const account = privateKeyToAccount(generatePrivateKey());
    this.chain = new SimChain(account.address.toLowerCase() as Address);
    this.firm = addressOf(seed * 1_000);
    this.second = this.next() < 0.5 ? addressOf(seed * 1_000 + 1) : null;
    this.debts = Array.from({ length: 6 }, (_, i) => ({
      reference: `s${seed}-${i}`,
      units: BigInt(10_000_000 + i * 1_000_000 + i + 1),
      addresses: [this.person()],
    }));
    const db = mortal(sql, () => (this.next() < this.mortality ? (this.next() < 0.5 ? 'before' : 'after') : null));
    this.app = {
      ...simApp(db, this.chain, account.address, APPROVAL_SECONDS, this.next() < 0.5 ? 0 : 1_000),
      log: {
        info: () => undefined,
        warn: (data, message) => {
          if (/was missing from the logs/.test(message)) count(`payments found by a search${this.likeBase ? ', at the pace of Base' : ''}`);
          if (/shared|differ/.test(message)) this.log.push(`     ${message} ${JSON.stringify(data)}`);
        },
      },
    };
    this.account = account;
    this.relayer = new Relayer(this.app, account);
    this.chain.which = () => this.next() < 0.35;
    // Of a random source of their own, so that the sequences stay those they were.
    const other = random(seed + 1_000_000);
    const kind = seed % 4;
    this.chain.keepsHashes = () => kind === 0 || (kind !== 1 && other() < 0.9);
    if (kind === 3) this.pace = () => BigInt(Math.floor(other() * 5));
    // Nodes that have forgotten what the contract was like at the final block.
    if (kind === 1) this.chain.remembers = 6;
    // Nodes that answer for a block of their own choice, and blocks that are replaced while an answer is on its way.
    if (kind >= 2) this.chain.deaf = () => other() < 0.2;
    // "Paid" only after so long that a round takes several steps: the two settings between 400 and 600 seconds, on this chain's scale.
    if (seed % 8 >= 4) {
      this.chain.logRange = 1;
      Object.assign(this.app.settings, { paidAfterSeconds: seed % 16 >= 8 ? 30 : 20 });
    }
    if (this.likeBase) {
      this.pace = () => (this.chain.blocks.length % 5 === 0 ? 1n : 0n);
      this.chain.remembers = 128;
      this.chain.logRange = 20;
      // What we send ourselves is found by its receipt. Here others send most of it.
      this.relays = false;
      const hole = (id: Hex): boolean => {
        if (!this.holes.has(id)) this.holes.set(id, other() < 0.5);
        return this.holes.get(id)!;
      };
      const readRange = this.chain.readRange as Chain['readRange'];
      Object.assign(this.chain, {
        readRange: async (...[from, to, { ours, only }]: Parameters<Chain['readRange']>) => {
          const all = await readRange(from, to, { ours });
          return only || all === null ? all : all.filter((l) => !hole(l.chainPayoutId));
        },
      });
      this.chain.between = () => this.answered();
    }
    if (kind % 2 === 1)
      this.chain.between = async () => {
        await this.interfere(other);
        // This question can be one of a round that was broken off, and be answered when the chain has to be quiet already.
        if (this.calm) return;
        // The newest block is replaced, often between two steps of a round.
        if (this.looking && this.log.length > 0 && this.chain.logRange === 1 && this.chain.other === null && other() < 0.03) {
          this.chain.reorganise(1);
          count('the newest block replaced in the middle of a long round');
        }
        if (!this.looking || this.log.length === 0 || this.chain.other !== null || other() >= 0.01) return;
        const before = this.chain.payments().length;
        this.chain.reorganise(1 + Math.floor(other() * 4), other() < 0.5 ? { grows: other() < 0.5 } : null);
        count('blocks replaced while an answer was on its way');
        count('payments dropped by a reorganisation', before - this.chain.payments().length);
      };
  }
  /** An answer to the search took its time. */
  private async answered(): Promise<void> {
    if (!this.searching) return;
    const before = this.clock;
    this.clock += this.seed % 16 === 2 ? 150 : 600;
    for (let n = Math.floor(this.clock / 200) - Math.floor(before / 200); n > 0; n--) this.chain.mine();
    if (Math.floor(this.clock / 2_000) === Math.floor(before / 2_000)) return;
    count('rounds of the main loop during a search, at the pace of Base');
    this.searching = false;
    try {
      await this.scan();
    } finally {
      this.searching = true;
    }
  }
  /** So many blocks, or as many as Base makes in that time. */
  private pass = (blocks: number): void => this.chain.pass(this.likeBase ? blocks * 10 : blocks);
  private busy = false;
  /** The firm does something while an answer is on its way, also between two steps of one round. */
  private async interfere(other: () => number): Promise<void> {
    if (!this.looking || this.busy || this.log.length === 0 || other() >= 0.02) return;
    this.busy = true;
    try {
      const what = other();
      await this.alive(() => (what < 0.5 ? this.change() : what < 0.7 ? this.withdraw() : this.pay(true)));
      count('requests in the middle of a round');
    } finally {
      this.busy = false;
    }
  }
  private person = (): Address => addressOf(this.seed * 1_000 + 100 + this.people++);
  private int = (from: number, to: number) => from + Math.floor(this.next() * (to - from + 1));
  private pick = <T>(list: readonly T[]): T | undefined => list[this.int(0, list.length - 1)];

  async run(): Promise<void> {
    // Every sequence has the database to itself.
    this.holder = await simFirm(this.sql, this.firm, this.second);
    this.chain.mine([{ kind: 'move', who: this.firm, units: 5_000_000_000n }]);
    this.chain.pass(FINAL_AFTER + 1);
    await readChain(this.app);
    if (this.pace) this.chain.pace = this.pace;
    // The same time as in the others.
    if (this.likeBase) this.chain.finalAfter = FINAL_AFTER * 10;
    // Not before: it refuses to begin with such a block.
    this.chain.hasty = () => (this.next() < 0.05 ? this.int(1, 12) : null);
    await this.look();

    const { chain } = this;
    const steps: ReadonlyArray<readonly [number, string, () => unknown]> = [
      [20, 'a new payout is made, asked for and approved', () => this.pay(true)],
      [5, 'a new payout is asked for and not approved', () => this.pay(false)],
      [7, 'somebody approves a payout that waits', () => this.one('awaiting_approval').then((p) => p && this.sign(p, true))],
      [8, 'a list is changed', () => this.change()],
      [6, 'a payout is withdrawn', () => this.withdraw()],
      [6, 'a withdrawn payout is taken up again', () => this.takeUp()],
      [18, 'those who came back are paid again, some at a new address', () => this.retry()],
      [5, 'a payout that ended is asked for again', () => this.one('expired').then((p) => p && this.request(p.id, true))],
      [this.likeBase ? 40 : 8, 'somebody sends an approved call they kept', () => this.sendKept()],
      [4, "the firm's wallet uses a payout's number for another list", () => this.otherList()],
      [8, 'USDC blocks somebody', () => chain.mine([{ kind: 'block', who: this.pick(this.debts)!.addresses.at(-1)! }])],
      [
        6,
        'USDC unblocks everybody',
        () => chain.mine(this.debts.flatMap((d) => d.addresses.map((who) => ({ kind: 'unblock' as const, who })))),
      ],
      [22, 'blocks are replaced', () => this.reorganise()],
      [8, 'one of two nodes falls behind', () => this.chain.fallBehind(this.int(0, 4))],
      [10, 'all nodes agree again', () => void (this.chain.other = null)],
      [12, 'blocks go by', () => this.pass(this.int(1, 6))],
      [10, 'many blocks go by', () => this.pass(FINAL_AFTER + 2)],
      [7, 'the time of all approvals runs out', () => chain.time(APPROVAL_SECONDS + 50)],
      [12, 'approvals last shorter or longer from now on', () => this.lasting()],
      [4, 'the firm spends everything elsewhere', () => chain.mine([{ kind: 'move', who: this.firm, units: -chain.holds(this.firm) }])],
      [6, 'the firm gets money', () => chain.mine([{ kind: 'move', who: this.firm, units: 1_000_000_000n }])],
      [10, 'blocks are held back or come again', () => void (chain.automine = !chain.automine)],
      [4, 'the relayer is switched off or on', () => void (this.relays = !this.relays)],
      [10, 'the server starts again and remembers nothing', () => this.restart()],
      [10, 'nothing', () => undefined],
    ];
    const total = steps.reduce((sum, [weight]) => sum + weight, 0);
    for (let n = 1; n <= STEPS; n++) {
      let ticket = this.next() * total;
      const [, name, act] = steps.find(([weight]) => (ticket -= weight) < 0) ?? steps.at(-1)!;
      this.log.push(`${n}. ${name}`);
      count(`step: ${name}`);
      this.mortality = this.next() < 0.3 ? 0.25 : 0;
      this.chain.trouble =
        this.next() < 0.1
          ? () => {
              if (this.next() < 0.1) throw new Error('the node is busy');
            }
          : () => undefined;
      await this.alive(async () => act());
      for (let i = this.int(0, 3); i > 0; i--) await this.alive(() => this.look());
      this.check();
      await this.finalStays();
    }
    this.log.push('quiet');
    this.calm = true;
    this.chain.hasty = () => null;
    this.chain.deaf = () => false;
    if (!this.likeBase) this.chain.between = () => undefined;
    this.mortality = 0;
    this.chain.trouble = () => undefined;
    this.chain.other = null;
    this.chain.automine = true;
    // Else the last blocks could be too quick for one of them to be old enough to count as final.
    if (!this.likeBase) this.chain.pace = () => 2n;
    this.relays = true;
    this.chain.mine(this.debts.flatMap((d) => d.addresses.map((who) => ({ kind: 'unblock' as const, who }))));
    this.chain.mine([{ kind: 'move', who: this.firm, units: 1_000_000_000n }]);
    // An older approval of the same payout can go on for longer than the newest one. Then it waits for that one's end.
    await this.quiet(
      (p) => !['approved', 'sending', 'seen'].includes(p.state) || p.waiting_for === 'earlier_approval_open',
      'something stays on its way',
    );
    const [ends] = await this.sql<{ last: bigint | null }[]>`SELECT max(valid_before) AS last FROM payout_versions`;
    const left = (ends?.last ?? 0n) - this.chain.blocks.at(-1)!.time;
    this.chain.time(Math.max(0, Number(left)) + 100);
    this.pass(FINAL_AFTER + 2);
    await this.quiet((p) => p.final || p.state === 'draft' || p.state === 'expired', 'something is never over');
    await this.agree();
  }

  /** Runs it, and lets the server die in it. A refusal is an answer; anything else is a fault. */
  private async alive(work: () => Promise<unknown>): Promise<void> {
    try {
      await work();
    } catch (err) {
      if (err instanceof Refusal) this.log.push(`     refused: ${err.code}`);
      else if (err instanceof Died) {
        count(`the server died ${err.message}`);
        await this.alive(() => this.restart());
      } else if (/payout_desk.other_branch/.test(String(err))) count('rounds thrown away: something came from another branch');
      else if (/the node is busy|the node left out/.test(String(err))) count('the node did not answer');
      else throw err;
    }
  }
  /** Only the database is left of what the server knew. */
  private async restart(): Promise<void> {
    Object.assign(this.app, {
      lines: new Lines(this.chain.app),
      synced: false,
      syncedAt: 0,
      strayHeads: 0,
      strayedSince: 0,
      head: 0n,
      relayer: 'on',
      relayerShared: false,
    });
    this.relayer = new Relayer(this.app, this.account);
  }
  /** Payouts that were not on the branch of the other node when a round of ours ended there. */
  private readonly notThere = new Set<Hex>();
  /**
   * One round of the server. The other node can have a newer block on its own branch, and nobody can tell that it is the dead one. Then we
   * follow it until ours is longer again, and what stands only on ours is not paid for so long.
   */
  private async look(): Promise<void> {
    try {
      await this.oneRound();
    } finally {
      const { other, blocks } = this.chain;
      const [c] = await this.sql<{ head_number: bigint; head_hash: Hex }[]>`SELECT head_number, head_hash FROM scan_cursor`;
      if (other && c && Number(c.head_number) >= other.fork && other.blocks[Number(c.head_number)]?.hash === c.head_hash) {
        count('rounds that ended on the branch of the other node');
        for (const b of blocks.slice(other.fork))
          for (const { landed } of b.results.values()) if (landed) this.notThere.add(landed.chainPayoutId);
      }
    }
  }
  private async scan(): Promise<void> {
    await readChain(this.app);
    if (this.relays) await this.relayer.tick();
    await this.relayer.idle();
  }
  private async oneRound(): Promise<void> {
    // Half a minute goes by between two rounds, so what got lost on the way is sent again.
    await this.sql`UPDATE relay_transactions SET sent_at = sent_at - interval '30 seconds' WHERE NOT settled`;
    await this.sql`UPDATE payouts SET search_after = now() WHERE search_from IS NOT NULL`;
    this.looking = true;
    const scan = () => this.scan();
    const search = async () => {
      this.searching = this.likeBase;
      await searchMissing(this.app).finally(() => (this.searching = false));
    };
    // The two loops run side by side, as in the server. Half of the sequences have them one after the other, and are the same every time.
    const ends = await Promise.allSettled(this.seed % 2 === 1 ? [scan(), search()] : [scan().then(search)]);
    this.looking = false;
    for (const end of ends) if (end.status === 'rejected') throw end.reason;
  }
  private async quiet(good: (p: PayoutRow) => boolean, what: string): Promise<void> {
    for (let left = 60; ; left--) {
      // One round can be thrown away here too: a node needs a few of them before it is asked for old blocks one by one.
      await this.alive(() => this.look());
      // Nothing is over while a payment is still looked for, whatever became of its list since.
      if ((await this.all()).every((p) => p.search_from === null && good(p))) return;
      if (left === 0) throw new Error(`${what}\n${await this.facts()}`);
      this.pass(1);
    }
  }
  private all = async (): Promise<PayoutRow[]> => [...(await this.sql<PayoutRow[]>`SELECT * FROM payouts ORDER BY created_at, id`)];
  private async one(...states: PayoutRow['state'][]): Promise<PayoutRow | undefined> {
    return this.pick((await this.all()).filter((p) => states.includes(p.state)));
  }
  async facts(): Promise<string> {
    const rows = await this.sql`
      SELECT left(p.id::text, 8) AS id, p.state, p.waiting_for, p.final, p.version, p.clear_until, g.block_number, g.version AS landed, j.wanted, j.refusal
      FROM payouts p LEFT JOIN landings g ON g.payout_id = p.id LEFT JOIN relay_jobs j ON j.payout_id = p.id AND j.version = p.version ORDER BY p.created_at`;
    const [cursor] = await this.sql`SELECT head_number, counted_number, final_number, final_time FROM scan_cursor`;
    const sent = await this
      .sql`SELECT relayer_nonce, status, empty, settled, block_number FROM relay_status ORDER BY relayer_nonce, created_at`;
    const counts = await this.sql`SELECT first, seen_count, seen_number FROM relayer_accounts`;
    return [...rows, ...sent, ...counts, { ...cursor, head: this.chain.blocks.length - 1 }]
      .map((r) => JSON.stringify(r, (_, v) => (typeof v === 'bigint' ? String(v) : v)))
      .join('\n');
  }

  // ---- what the firm and others do

  private line = (d: Debt) => ({ address: d.addresses.at(-1)!, amount: text(d.units), reference: d.reference });
  private async request(id: string, sign: boolean): Promise<void> {
    const [p] = await this.sql<PayoutRow[]>`SELECT * FROM payouts WHERE id = ${id}`;
    const version = await versionOf(this.sql, id, p!.version);
    const waits = p!.state === 'awaiting_approval';
    await requestApproval(this.app, { holder: this.holder, id, input: { version: p!.version, acceptWarnings: version.warnings } });
    if (!waits) await this.lasts(id);
    if (sign) await this.sign(p!, this.next() < 0.85);
  }
  /** The setting changes, as when the service starts again with another one. */
  private async lasting(): Promise<void> {
    const approvalSeconds = this.pick([60, APPROVAL_SECONDS, 3_600])!;
    // In place: the relayer holds the same object.
    Object.assign(this.app.settings, { approvalSeconds });
    this.log.push(`     ${approvalSeconds} seconds`);
    // Most of what can go wrong here needs a list that is changed right after.
    if (this.next() < 0.7) await this.change('awaiting_approval', 'approved');
  }
  /** An approval lasts as long as it is set to now, however long an older one goes on. A second more when that end is taken already. */
  private async lasts(id: string): Promise<void> {
    const [p] = await this.sql<PayoutRow[]>`SELECT * FROM payouts WHERE id = ${id}`;
    const { valid_before: end, version } = await versionOf(this.sql, id, p!.version);
    const [head] = await this.sql<{ head_time: bigint }[]>`SELECT head_time FROM scan_cursor`;
    const wanted = head!.head_time + BigInt(this.app.settings.approvalSeconds);
    if (end === null || end < wanted || end > wanted + BigInt(version)) throw new Error(`an approval ends at ${end}, and not at ${wanted}`);
    const [older] = await this.sql`SELECT 1 FROM payout_versions WHERE payout_id = ${id} AND valid_before > ${end}`;
    if (older) count('approvals that end before an older one of the same payout');
  }
  private async sign(seenBefore: PayoutRow, everybody: boolean): Promise<void> {
    const [p] = await this.sql<PayoutRow[]>`SELECT * FROM payouts WHERE id = ${seenBefore.id}`;
    if (p!.state !== 'awaiting_approval') return;
    const version = await versionOf(this.sql, p!.id, p!.version);
    // The only way that somebody comes back: USDC blocks the address after the list was checked.
    if (this.next() < 0.3) {
      const line = this.pick(await linesOf(this.sql, p!.id, p!.version))!;
      this.chain.mine([{ kind: 'block', who: line.address! }]);
      count('people blocked after the list was checked');
    }
    const firm = await firmById(this.sql, this.holder.firmId);
    const roles = version.second_approver === null ? (['firm'] as const) : (['firm', 'second'] as const);
    for (const role of everybody ? roles : roles.slice(-1)) {
      const who = role === 'firm' ? this.firm : version.second_approver!;
      await approve(this.app, p!.approval_code, {
        version: p!.version,
        wallet: who,
        signature: signed(who, digestOf(toSign(this.app, { firm, payout: p!, version, role }))),
      });
    }
    const [job] = await this.sql<{ data: Hex }[]>`SELECT data FROM relay_jobs WHERE payout_id = ${p!.id} AND version = ${p!.version}`;
    if (job && this.next() < 0.6) this.kept.push(job.data);
  }
  private async pay(sign: boolean): Promise<void> {
    const debts = this.debts.filter(() => this.next() < 0.45);
    if (debts.length === 0) return;
    for (const d of debts) if (this.next() < 0.15) d.addresses.push(this.person());
    const key = randomUUID();
    const make = () =>
      createPayout(this.app, {
        holder: this.holder,
        keyed: { key, hash: sha256(key) },
        input: { title: `Debts ${key}`, list: { lines: debts.map(this.line) } },
      });
    // Whoever gets no answer asks again with the same key.
    const id = await make().catch((err) => (err instanceof Died ? make() : Promise.reject(err)));
    const { problems } = await versionOf(this.sql, id, 1);
    const taken = new Set(problems.filter((x) => x.level === 'error').map((x) => x.line));
    if (taken.size > 0) {
      count('lists refused because of a reference that is taken');
      const rest = debts.filter((_, i) => !taken.has(i + 1));
      if (rest.length === 0) return;
      await changeList(this.app, { holder: this.holder, id, input: { version: 1, list: { lines: rest.map(this.line) } } });
    }
    await this.request(id, sign);
  }
  private async change(...of: PayoutRow['state'][]): Promise<void> {
    const p = await this.one(...(of.length > 0 ? of : (['draft', 'awaiting_approval', 'approved', 'expired'] as const)));
    const debts = this.debts.filter(() => this.next() < 0.4);
    if (!p || debts.length === 0) return;
    // One that stands in a block our picture reaches to is paid, and its list stays as it is, whatever a round is doing.
    const [cursor] = await this.sql<{ head_number: bigint; head_hash: Hex }[]>`SELECT head_number, head_hash FROM scan_cursor`;
    const { head_number: end, head_hash: hash } = cursor!;
    const onChain = () =>
      this.chain.blocks[Number(end)]?.hash === hash &&
      this.chain.blocks
        .slice(0, Number(end) + 1)
        .some((b) => [...b.results.values()].some((r) => r.landed?.firm === this.firm && r.landed.chainPayoutId === p.chain_payout_id));
    const paid = onChain();
    await changeList(this.app, { holder: this.holder, id: p.id, input: { version: p.version, list: { lines: debts.map(this.line) } } });
    if (paid && onChain()) throw new Error(`the list of ${p.id} was changed although it was paid by block ${end}`);
    if (p.state !== 'draft') count('lists changed after an approval was asked for');
    if (this.next() < 0.8) await this.request(p.id, true);
  }
  private async withdraw(): Promise<void> {
    const p = await this.one('draft', 'awaiting_approval', 'approved', 'expired');
    if (!p) return;
    await withdraw(this.app, this.holder, p.id);
    if (p.state === 'approved') count('payouts withdrawn after they were approved');
  }
  /** What was signed for it before may be sent all the same, now or later. */
  private async takeUp(): Promise<void> {
    const p = await this.one('withdrawn');
    if (!p) return;
    await takeUp(this.app, this.holder, p.id);
    count('payouts taken up again after they were withdrawn');
    if (this.next() < 0.8) await this.request(p.id, true);
  }
  private async retry(): Promise<void> {
    const back = await this.sql<{ id: string; final: boolean }[]>`
      SELECT p.id, p.final FROM payouts p JOIN landings g ON g.payout_id = p.id WHERE p.state = 'paid' AND g.returned_people > 0 ORDER BY p.created_at, p.id`;
    const first = this.pick(back);
    if (!first) return;
    if (!first.final) count('retries tried before the first payout was final');
    const id = await retryReturned(this.app, this.holder, first.id);
    count('retries');
    const [p] = await this.sql<PayoutRow[]>`SELECT * FROM payouts WHERE id = ${id}`;
    if (!['draft', 'expired'].includes(p!.state)) return;
    if (this.next() < 0.7) {
      const lines = (await linesOf(this.sql, id, p!.version)).map((l) => {
        const debt = this.debts.find((d) => d.reference === l.reference)!;
        debt.addresses.push(this.person());
        return this.line(debt);
      });
      await changeList(this.app, { holder: this.holder, id, input: { version: p!.version, list: { lines } } });
    }
    await this.request(id, true);
  }
  private sendKept(): void {
    const call = this.pick(this.kept);
    if (!call) return;
    this.chain.stranger(call, `${this.log.length}`);
    count('approved calls sent by somebody else');
  }
  private async otherList(): Promise<void> {
    const p = await this.one('awaiting_approval', 'approved', 'sending');
    if (!p) return;
    const lines = [{ address: this.person(), units: 1n }];
    const terms = {
      contract: this.chain.contract,
      firm: this.firm,
      chainPayoutId: p.chain_payout_id,
      secondApprover: null,
      validBefore: this.chain.blocks.at(-1)!.time + 100_000n,
    };
    const digest = digestOf(firmTypedData(terms, authorizationNonce(terms, listHash(lines)), 1n));
    this.chain.stranger(payCall(terms, { lines, firmSignature: signed(this.firm, digest), secondSignature: '0x' }), `${this.log.length}`);
    count('numbers used for another list');
  }
  private async reorganise(): Promise<void> {
    const depth = this.next() < 0.4 ? this.int(1, 3) : this.int(4, FINAL_AFTER - 1);
    const before = this.chain.payments().length;
    const left = this.next() < 0.6 ? { grows: this.next() < 0.5 } : null;
    if (left) count('reorganisations that one of two nodes did not follow');
    this.chain.reorganise(depth, left);
    this.log.push(`     ${depth} blocks`);
    count('payments dropped by a reorganisation', before - this.chain.payments().length);
    if (before > this.chain.payments().length && this.next() < 0.4) this.sendKept();
    if (left === null || this.next() < 0.6) return;
    // That node stays there until the blocks where the branches part are long final. Then the server forgets its line, and asks.
    count('one node stayed on a dead branch below our final block, and the server started again');
    for (let i = 0; i < 6; i++) {
      this.pass(FINAL_AFTER / 4);
      await this.alive(() => this.look());
    }
    await this.alive(() => this.restart());
    for (let i = 0; i < 4; i++) {
      await this.alive(() => this.look());
      this.chain.mine();
    }
  }

  // ---- what must hold

  /** What we call final is on the chain, whatever happened since. */
  private async finalStays(): Promise<void> {
    const [c] = await this.sql<{ final_number: bigint; final_hash: Hex }[]>`SELECT final_number, final_hash FROM scan_cursor`;
    if (this.chain.blocks[Number(c!.final_number)]?.hash !== c!.final_hash)
      throw new Error(`block ${c!.final_number} was final and is gone`);
    // Nobody hears that a payment is gone whose block never left the chain, unless we followed another branch that does not have it.
    const reopened = await this.sql<{ id: string; chain_payout_id: Hex }[]>`SELECT id, chain_payout_id FROM payouts WHERE reopened > 0`;
    for (const p of reopened)
      if (!this.chain.dropped.has(p.chain_payout_id) && !this.notThere.has(p.chain_payout_id))
        throw new Error(`${p.id} was told as reopened, and its block was always there`);
  }
  private check(): void {
    const sent = this.chain.payments();
    for (const d of this.debts) {
      const got = sent.filter((t) => t.units === d.units);
      if (got.length > 1) throw new Error(`${d.reference} was paid ${got.length} times`);
      if (got.some((t) => !d.addresses.includes(t.to))) throw new Error(`${d.reference} went to somebody else`);
    }
  }
  private async agree(): Promise<void> {
    this.check();
    const left = this.chain.payments().filter((t) => t.units !== 1n);
    for (const p of await this.all()) {
      if (p.state !== 'paid') continue;
      const [g] = await this.sql<{ version: number }[]>`SELECT version FROM landings WHERE payout_id = ${p.id}`;
      const outcomes = await this.sql<{ idx: number; outcome: string }[]>`SELECT idx, outcome FROM landing_lines WHERE payout_id = ${p.id}`;
      for (const l of await linesOf(this.sql, p.id, g!.version)) {
        const at = left.findIndex(
          (t) => t.id === p.chain_payout_id && t.to === l.address && t.units === toTokenUnits(parseAmount(l.amount!)),
        );
        const paid = outcomes.find((o) => o.idx === l.idx)?.outcome === 'paid';
        if (paid !== at >= 0)
          throw new Error(
            `line ${l.idx + 1} of ${p.id} is ${paid ? 'paid here and not' : 'not paid here but'} on the chain\n${await this.facts()}`,
          );
        if (paid) left.splice(at, 1);
      }
      count('payouts paid');
    }
    if (left.length > 0) throw new Error(`the chain paid ${left.length} people that no payout here knows of\n${await this.facts()}`);
    const paid = this.debts.filter((d) => this.chain.payments().some((t) => t.units === d.units)).map((d) => d.reference);
    const claims = (await this.sql<{ reference: string }[]>`SELECT reference FROM reference_claims`).map((c) => c.reference);
    expect(claims.sort(), await this.facts()).toEqual(paid.sort());
    // Until the block of our last transaction is final.
    const unsettled = async () =>
      (await this.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM relay_transactions WHERE NOT settled`)[0]!.n;
    for (let left = 2 * FINAL_AFTER; left > 0 && (await unsettled()) > 0; left--) {
      this.pass(1);
      await this.look();
    }
    if ((await unsettled()) > 0)
      throw new Error(`some of our transactions are never settled
${await this.facts()}`);
    // Our own list of what we paid is what the chain's receipts say.
    const fees = await this.chain.fees(this.chain.blocks.at(-1)!.time - 86_400n);
    const { all, open } = await spent(this.sql, null);
    if (all !== fees || open !== 0n) throw new Error(`we count ${all} in fees, ${open} of it open, and the chain says ${fees}`);
    count('fees compared with the chain', fees > 0n ? 1 : 0);
    const told = await this.sql<
      { type: string; id: string }[]
    >`SELECT type, body::json -> 'data' -> 'payout' ->> 'id' AS id FROM webhook_events`;
    for (const p of (await this.all()).filter((x) => x.state === 'paid')) {
      const of = (type: string) => told.filter((e) => e.id === p.id && e.type === type).length;
      if (of('payout.final') !== 1 || of('payout.paid') !== of('payout.reopened') + 1)
        throw new Error(
          `${p.id} was told ${of('payout.paid')} times paid, ${of('payout.reopened')} times reopened, ${of('payout.final')} times final`,
        );
      count('payouts told as paid, dropped by the chain and paid again', of('payout.reopened') > 0 ? 1 : 0);
    }
    if (this.app.stopped !== null) throw new Error(this.app.stopped);
    // Every block we wrote down is one of the chain's, and shows there what we say.
    const landings = await this.sql<
      { tx_hash: Hex; block_number: bigint; block_hash: Hex }[]
    >`SELECT tx_hash, block_number, block_hash FROM landings`;
    for (const l of landings) {
      const block = this.chain.blocks[Number(l.block_number)];
      if (block?.hash !== l.block_hash || !block.results.get(l.tx_hash)?.landed)
        throw new Error(`${l.tx_hash} is not in block ${l.block_number}`);
    }
    const mined = await this.sql<
      { tx_hash: Hex; block_number: bigint }[]
    >`SELECT tx_hash, block_number FROM relay_transactions WHERE block_number IS NOT NULL`;
    for (const t of mined)
      if (!this.chain.blocks[Number(t.block_number)]?.results.has(t.tx_hash))
        throw new Error(`our transaction ${t.tx_hash} is not in block ${t.block_number}
${await this.facts()}`);
    count('questions answered by the other node', this.chain.strayed);
    count('times the past was told in one question', this.chain.pasts);
    count('blocks called final too early', this.chain.hastened);
    count('questions answered for another block than the one asked about', this.chain.misheard);
    count('debts paid', paid.length);
    count('debts still open at the end', this.debts.length - paid.length);
  }
}

it(`${SEQUENCES} sequences: nobody is paid twice, what we say is what the chain shows, and nothing is stuck`, async () => {
  const failed: string[] = [];
  const started = Date.now();
  let [next, done] = [FIRST_SEED, 0];
  const lane = async (sql: Sql): Promise<void> => {
    while (next < FIRST_SEED + SEQUENCES && failed.length < 5) {
      const seed = next++;
      const sequence = new Sequence(seed, sql);
      try {
        await sequence.run();
      } catch (err) {
        failed.push(
          [`SEED ${seed}`, ...sequence.log, err instanceof Error ? (err.stack ?? err.message).slice(0, 3_000) : String(err)].join('\n'),
        );
        process.stdout.write(`${failed.at(-1)}\n`);
      }
      if (++done % 50 === 0)
        process.stdout.write(`${done} done, ${Math.round((Date.now() - started) / 1000)} s, ${failed.length} failed\n`);
    }
  };
  await Promise.all(lanes.map(({ sql }) => lane(sql)));
  expect(failed.length).toBe(0);
});
