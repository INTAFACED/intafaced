import { randomBytes } from 'node:crypto';
import type { Payout, PayoutSummary } from '@intafaced/payout-desk-contract';
import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { parseAbi, parseAbiItem, parseEther, type Address, type Hex } from 'viem';
import { authorizationNonce, firmTypedData, listHash, payCall } from '../../src/chain/desk.js';
import { TOKEN } from '../../src/chain/network.js';
import { FINAL_AFTER, localAccount } from '../support/local-chain.js';
import { codeOf, usdc, World, type TestFirm } from '../support/world.js';

/**
 * Anything that can happen, in any order. A sequence is a firm that owes some people money, and some twenty steps drawn from its seed:
 * it tries to pay everybody again and again, with new lists, retries and new addresses, while blocks are replaced, servers die, time
 * runs out and USDC blocks people. After every step the chain is asked who really got money.
 *
 * What must hold, judged by the token's own transfers: nobody is ever paid twice for one reference; when all is quiet every
 * statement says exactly what the chain shows; and nothing is stuck.
 *
 *   SERVER_SEQUENCES=300 SEED=1 pnpm test:long test/e2e/random.test.ts     that many, with the seeds SEED, SEED + 1, ...
 */
const SEQUENCES = Number(process.env.SERVER_SEQUENCES ?? 3);
const FIRST_SEED = Number(process.env.SEED ?? 1);
const STEPS = 22;
const APPROVAL_SECONDS = 600;

/** What the sequences really made happen. A run in which nothing did proves nothing. */
const seen: Record<string, number> = {};
const count = (what: string, n = 1): void => {
  seen[what] = (seen[what] ?? 0) + n;
};

let w: World;
/** Anvil forgets old states after some hundreds of blocks and then cannot replace them, so a long run gets a new chain now and then. */
const MOST_BLOCKS = 600;
async function freshWorld(): Promise<void> {
  if (w) await closeWorld();
  w = await World.create(inject('postgres'));
}
async function closeWorld(): Promise<void> {
  const [ours] = await w.sql<Record<string, number>[]>`
    SELECT count(*)::int AS "transactions we sent", (count(*) FILTER (WHERE empty))::int AS "empty ones in place of unwanted ones",
      (count(*) FILTER (WHERE status = 'reverted'))::int AS "refused by the chain",
      (count(*) FILTER (WHERE status = 'replaced' AND NOT empty))::int AS "replaced ones" FROM relay_status`;
  for (const [what, n] of Object.entries(ours ?? {})) count(what, n);
  await w.stop();
}
beforeAll(freshWorld);
afterAll(async () => {
  if (w) await closeWorld();
  process.stdout.write(`\nWhat happened in seeds ${FIRST_SEED} to ${FIRST_SEED + SEQUENCES - 1}:\n`);
  for (const [what, n] of Object.entries(seen)) process.stdout.write(`  ${String(n).padStart(6)}  ${what}\n`);
});

const TRANSFER = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
const ERC20 = parseAbi(['function transfer(address to, uint256 value) returns (bool)']);
const outsider = localAccount(6);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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

/** Something the firm owes once. The amount is like no other, so every transfer on the chain tells which debt it paid. */
interface Debt {
  reference: string;
  amount: string;
  addresses: Address[];
}

class Sequence {
  readonly log: string[] = [];
  private readonly next: () => number;
  private firm!: TestFirm;
  private debts: Debt[] = [];
  private readonly payouts = new Set<string>();
  /** Approved calls that somebody kept, for lists that may have been changed or withdrawn since. */
  private readonly kept: Array<{ to: Address; data: Hex }> = [];
  private readonly blocked = new Set<Address>();
  private firstBlock = 0n;
  private relayer = true;
  private stalled = false;

  constructor(readonly seed: number) {
    this.next = random(seed);
  }
  private int(from: number, to: number): number {
    return from + Math.floor(this.next() * (to - from + 1));
  }
  private pick<T>(list: readonly T[]): T | undefined {
    return list[this.int(0, list.length - 1)];
  }
  private note(text: string): void {
    this.log.push(`     ${text}`);
  }

  async run(): Promise<void> {
    await this.server(true);
    this.firm = await w.newFirm(this.next() < 0.5 ? 'one' : 'two', usdc(5_000));
    await w.chain.client.setBalance({ address: this.firm.wallet, value: parseEther('1') });
    // The firm and its money are there for good. Everything after this can be taken back.
    await w.finalize();
    this.firstBlock = await w.chain.client.getBlockNumber({ cacheTime: 0 });
    this.debts = Array.from({ length: 6 }, (_, i) => ({
      reference: `s${this.seed}-${i + 1}`,
      amount: `${10 + i}.${String((this.seed % 9_000) + 1).padStart(4, '0')}${i + 1}1`,
      addresses: [this.address()],
    }));

    const steps: ReadonlyArray<readonly [number, string, () => Promise<unknown>]> = [
      [20, 'a new payout is made, asked for and approved', () => this.pay(true)],
      [5, 'a new payout is asked for and not approved', () => this.pay(false)],
      [8, 'somebody approves a payout that waits', () => this.approve()],
      [7, 'a list is changed', () => this.change()],
      [7, 'a payout is withdrawn', () => this.withdraw()],
      [22, 'those who came back are paid again, some at a new address', () => this.retry()],
      [5, 'a payout that ended is asked for again', () => this.again()],
      [6, 'somebody sends an approved call they kept', () => this.sendKept()],
      [3, "the firm's wallet uses a payout's number for another list", () => this.otherList()],
      [10, 'USDC blocks somebody', () => this.block()],
      [5, 'USDC unblocks everybody', () => this.unblock()],
      [18, 'blocks are replaced', () => this.reorganise()],
      [10, 'blocks go by', () => (this.stalled ? sleep(50) : w.chain.client.mine({ blocks: this.int(1, 6) }))],
      [8, 'many blocks go by', () => (this.stalled ? sleep(50) : w.finalize())],
      [6, 'the time of all approvals runs out', () => this.time()],
      [4, 'the firm spends everything elsewhere', () => this.empty()],
      [6, 'the firm gets money', () => (this.stalled ? sleep(50) : w.chain.mint(this.firm.wallet, usdc(1_000)))],
      [5, 'no blocks for a while', () => this.stall(true)],
      [8, 'something changes while a transaction is on its way', () => this.changeOnTheWay()],
      [6, 'blocks again', () => this.stall(false)],
      [8, 'the server is killed', () => this.server(this.relayer)],
      [4, 'the relayer is switched', () => this.server(!this.relayer)],
      [10, 'nothing', () => sleep(this.int(50, 600))],
    ];
    const total = steps.reduce((sum, [weight]) => sum + weight, 0);
    for (let n = 1; n <= STEPS; n++) {
      let ticket = this.next() * total;
      const [, name, act] = steps.find(([weight]) => (ticket -= weight) < 0) ?? steps.at(-1)!;
      this.log.push(`${n}. ${name}`);
      count(`step: ${name}`);
      await act();
      if (this.next() < 0.6) await sleep(this.int(20, 250));
      await this.check();
    }
    this.log.push('quiet');
    await this.stall(false);
    if (!this.relayer) await this.server(true);
    await this.unblock();
    await w.chain.mint(this.firm.wallet, usdc(1_000));
    // What is approved is paid now. What nobody approved runs out.
    // A payout that failed several times is tried again after five minutes at most.
    await w.until('nothing on its way', async () => (await this.all()).every((p) => !['approved', 'sending', 'seen'].includes(p.state)), {
      seconds: 900,
    });
    // Past the end of everything that was ever signed: a branch can be earlier than the one on which it was asked for.
    const [ends] = await w.sql<{ last: string | null }[]>`
      SELECT max(v.valid_before)::text AS last FROM payout_versions v JOIN payouts p ON p.id = v.payout_id WHERE p.firm_id = ${this.firm.id}`;
    const left = BigInt(ends?.last ?? 0) - (await w.chain.client.getBlock()).timestamp;
    await w.chain.client.increaseTime({ seconds: Math.max(0, Number(left)) + 100 });
    await w.finalize();
    await this.agree();
  }

  /** What our tables say, for a sequence that failed. */
  async facts(): Promise<string> {
    const rows = await w.sql`
      SELECT left(p.id::text, 8) AS id, p.state, p.waiting_for, p.final, p.version, p.clear_until, g.block_number, j.wanted, j.refusal, j.tries,
        (j.next_try_at - now())::text AS next, (SELECT string_agg(t.relayer_nonce || ' ' || t.status || CASE WHEN t.empty THEN ' empty' ELSE '' END, ', ')
          FROM relay_status t WHERE t.job_id = j.id) AS sent
      FROM payouts p LEFT JOIN landings g ON g.payout_id = p.id LEFT JOIN relay_jobs j ON j.payout_id = p.id AND j.version = p.version
      WHERE p.firm_id = ${this.firm.id} ORDER BY p.created_at`;
    const [cursor] = await w.sql`SELECT head_number, counted_number, final_number, head_time FROM scan_cursor`;
    const head = await w.chain.client.getBlockNumber({ cacheTime: 0 });
    return [...rows, { ...cursor, head: String(head) }].map((r) => JSON.stringify(r)).join('\n');
  }

  // ---- what can happen

  private address(): Address {
    return `0x${Array.from({ length: 40 }, () => this.int(0, 15).toString(16)).join('')}`;
  }
  private async server(relayer: boolean): Promise<void> {
    for (const server of [...w.servers]) await w.kill(server);
    this.relayer = relayer;
    await w.start({
      relayer,
      env: {
        PAYOUT_DESK_POLL_MS: '50',
        PAYOUT_DESK_RELAY_BUMP_SECONDS: '1',
        PAYOUT_DESK_APPROVAL_SECONDS: String(APPROVAL_SECONDS),
      },
    });
  }

  /** Calls may be refused, by name. They may not fail. */
  private async ask<T = Payout>(path: string, body?: unknown, idempotencyKey?: string): Promise<T | null> {
    const reply = await w.call<T>('POST', path, { key: this.firm.key, body, ...(idempotencyKey ? { idempotencyKey } : {}) });
    if (reply.status === 200) return reply.body;
    this.note(`refused: ${reply.body.error?.code}`);
    expect(reply.body.error?.code, `${path} answered ${reply.status} ${JSON.stringify(reply.body)}`).toMatch(/^payout_desk\./);
    expect(reply.status).not.toBe(500);
    return null;
  }
  private all = async (): Promise<PayoutSummary[]> =>
    (await w.ok<{ payouts: PayoutSummary[] }>('GET', '/v1/payouts', { key: this.firm.key })).payouts;
  private async one(...states: Payout['state'][]): Promise<Payout | null> {
    const found = this.pick((await this.all()).filter((p) => states.includes(p.state)));
    return found ? w.payout(this.firm, found.id) : null;
  }

  private line(d: Debt) {
    return { address: d.addresses.at(-1)!, amount: d.amount, reference: d.reference };
  }
  /** Asks for approval, says yes to every warning, and takes "no" for an answer. */
  private async request(p: Payout): Promise<Payout | null> {
    if (p.errors > 0) {
      count('lists refused because of a reference that is taken', p.problems.some((x) => x.code === 'reference_already_used') ? 1 : 0);
      return null;
    }
    return this.ask(`/v1/payouts/${p.id}/request`, { version: p.version, acceptWarnings: p.warnings });
  }
  private async sign(p: Payout, everybody: boolean): Promise<void> {
    // The only way that somebody comes back: USDC blocks the address after the list was checked.
    if (!this.stalled && this.next() < 0.4) {
      const who = this.pick(p.lines)!.address.toLowerCase() as Address;
      await w.chain.block(who);
      this.blocked.add(who);
      count('people blocked after the list was checked');
    }
    const path = `/v1/approvals/${codeOf(p.approveUrl!)}`;
    for (const signer of everybody ? this.firm.signers : this.firm.signers.slice(-1)) {
      const page = await w.approvalOf(p);
      const mine = page.toSign.find((s) => s.address === signer.address);
      if (!mine) return;
      await this.ask(path, { version: page.payout.version, wallet: signer.address, signature: await w.sign(signer, mine.typedData) });
    }
    if (this.next() < 0.6) await this.keep(p.id);
  }
  private async keep(id: string): Promise<void> {
    const reply = await w.call<{ to: Address; data: Hex }>('GET', `/v1/payouts/${id}/transaction`, { key: this.firm.key });
    if (reply.status === 200) this.kept.push(reply.body);
  }

  /** The firm forgets what it did before: it puts any of its debts on the list, and the desk has to notice. */
  private async pay(approve: boolean): Promise<void> {
    const debts = this.debts.filter(() => this.next() < 0.45);
    if (debts.length === 0) return;
    for (const d of debts) if (this.next() < 0.15) d.addresses.push(this.address());
    const made = await this.ask(
      '/v1/payouts',
      { title: 'Debts', list: { lines: debts.map((d) => this.line(d)) } },
      randomBytes(8).toString('hex'),
    );
    if (!made) return;
    this.payouts.add(made.id);
    // Those that are taken already are left out, as a person would do.
    const taken = new Set(made.problems.filter((p) => p.level === 'error').map((p) => p.line));
    let draft: Payout | null = made;
    if (taken.size > 0 && taken.size < debts.length) {
      const rest = debts.filter((_, i) => !taken.has(i + 1)).map((d) => this.line(d));
      draft = await this.ask(`/v1/payouts/${made.id}/list`, { version: 1, list: { lines: rest } });
    }
    const asked = draft && (await this.request(draft));
    if (asked && approve) await this.sign(asked, this.next() < 0.85);
  }
  private async approve(): Promise<void> {
    const p = await this.one('awaiting_approval');
    if (p) await this.sign(p, true);
  }
  private async change(): Promise<void> {
    const p = await this.one('draft', 'awaiting_approval', 'approved', 'expired');
    if (!p) return;
    const debts = this.debts.filter(() => this.next() < 0.4);
    if (debts.length === 0) return;
    const changed = await this.ask(`/v1/payouts/${p.id}/list`, { version: p.version, list: { lines: debts.map((d) => this.line(d)) } });
    if (changed) count('lists changed after an approval was asked for', p.state === 'draft' ? 0 : 1);
    const asked = changed && this.next() < 0.8 ? await this.request(changed) : null;
    if (asked) await this.sign(asked, this.next() < 0.8);
  }
  private async withdraw(): Promise<void> {
    const p = await this.one('draft', 'awaiting_approval', 'approved', 'expired');
    if (p && (await this.ask(`/v1/payouts/${p.id}/withdraw`)))
      count('payouts withdrawn after a signature', p.approval?.approvers.some((a) => a.approvedAt) ? 1 : 0);
  }
  private async retry(): Promise<void> {
    const paid = (await this.all()).filter((p) => p.state === 'paid' && (p.result?.returnedPeople ?? 0) > 0);
    const from = this.pick(paid);
    if (!from) return;
    let made = await this.ask(`/v1/payouts/${from.id}/retry`);
    if (!made && !from.final && !this.stalled && this.next() < 0.7) {
      count('retries refused because the first payout was not final');
      await w.until('the first payout to be final', async () => (await w.payout(this.firm, from.id)).final).catch(() => undefined);
      made = await this.ask(`/v1/payouts/${from.id}/retry`);
    }
    if (!made) return;
    this.payouts.add(made.id);
    count('retries');
    if (this.next() < 0.7 && ['draft', 'expired'].includes(made.state)) {
      const lines = made.lines.map((l) => {
        const debt = this.debts.find((d) => d.reference === l.reference)!;
        debt.addresses.push(this.address());
        return this.line(debt);
      });
      made = await this.ask(`/v1/payouts/${made.id}/list`, { version: made.version, list: { lines } });
    }
    if (!made || !['draft', 'expired'].includes(made.state)) return;
    const asked = await this.request(made);
    if (asked) {
      count('retries that could be asked for');
      await this.sign(asked, true);
    }
  }
  private async again(): Promise<void> {
    const p = await this.one('expired');
    const asked = p && (await this.request(p));
    if (asked) await this.sign(asked, true);
  }

  /** Sent by somebody who has nothing to do with it: whoever holds an approved call can use it. */
  private async send(call: { to: Address; data: Hex } | undefined): Promise<void> {
    if (!call) return;
    await w.chain.client
      .sendTransaction({ account: outsider, to: call.to, data: call.data, gas: 1_500_000n })
      .then(() => count('approved calls sent by somebody else'))
      .catch((err: Error) => this.note(err.message.split('\n')[0]!));
  }
  private sendKept = () => this.send(this.pick(this.kept));
  private async otherList(): Promise<void> {
    const p = await this.one('awaiting_approval', 'approved', 'sending');
    if (!p) return;
    const { terms } = await w.approvalOf(p);
    if (!terms) return;
    const mine = {
      contract: w.chain.contract,
      firm: this.firm.wallet,
      chainPayoutId: terms.payout as Hex,
      secondApprover: null,
      validBefore: (await w.chain.client.getBlock()).timestamp + 100_000n,
    };
    const lines = [{ address: this.address(), units: 1n }];
    const signature = await w.sign(this.firm.signers[0]!, firmTypedData(mine, authorizationNonce(mine, listHash(lines)), 1n));
    await this.send({ to: w.chain.contract, data: payCall(mine, { lines, firmSignature: signature, secondSignature: '0x' }) });
    count('numbers used for another list');
  }

  private async block(): Promise<void> {
    if (this.stalled) return;
    const who = this.pick(this.debts)!.addresses.at(-1)!;
    await w.chain.block(who);
    this.blocked.add(who);
  }
  private async unblock(): Promise<void> {
    if (this.stalled) return;
    for (const who of this.blocked) await w.chain.unblock(who);
    this.blocked.clear();
  }

  private async reorganise(): Promise<void> {
    if (this.stalled) return;
    // Up to the last block that is not final yet. Short ones are the common ones.
    const depth = this.next() < 0.4 ? this.int(1, 3) : this.int(4, FINAL_AFTER - 1);
    const before = await this.transfers();
    await w.chain.client.request({ method: 'anvil_reorg' as never, params: [depth, []] as never });
    const after = await this.transfers();
    this.note(`${depth} blocks`);
    count('payments dropped by a reorganisation', Math.max(0, before.length - after.length));
    // Somebody who holds the call may bring it back into another block at once.
    if (before.length > after.length && this.next() < 0.4) await this.sendKept();
  }
  private async time(): Promise<void> {
    await w.chain.client.increaseTime({ seconds: APPROVAL_SECONDS + 50 });
    if (!this.stalled) await w.chain.client.mine({ blocks: 1 });
  }
  private async empty(): Promise<void> {
    const value = await w.balance(this.firm.wallet);
    if (value === 0n) return;
    await w.chain.client
      .writeContract({
        account: this.firm.signers[0]!,
        address: TOKEN,
        abi: ERC20,
        functionName: 'transfer',
        args: [localAccount(7).address, value],
        gas: 100_000n,
        maxPriorityFeePerGas: 10n ** 12n,
        maxFeePerGas: 2n * 10n ** 12n,
      })
      .catch((err: Error) => this.note(err.message.split('\n')[0]!));
  }
  private async stall(on: boolean): Promise<void> {
    this.stalled = on;
    await w.chain.client.setAutomine(!on);
    if (!on) await w.chain.client.mine({ blocks: 1 });
  }
  /** Holds back the blocks, has something sent, and then takes away the reason for it, or the money, or only waits for a higher fee. */
  private async changeOnTheWay(): Promise<void> {
    await this.stall(true);
    await this.pay(true);
    await sleep(this.int(100, 500));
    await this.pick([() => this.empty(), () => this.otherList(), () => this.time(), () => this.withdraw(), () => sleep(1_300)])!();
    if (this.next() < 0.5) await sleep(this.int(100, 1_500));
    if (this.next() < 0.7) await this.stall(false);
  }

  // ---- what must hold

  /** What the contract sent to people since this sequence began, read here and not from our service. */
  private async transfers(): Promise<Array<{ to: Address; value: bigint }>> {
    const logs = await w.chain.client.getLogs({
      address: TOKEN,
      event: TRANSFER,
      args: { from: w.chain.contract },
      fromBlock: this.firstBlock,
      strict: true,
    });
    return logs
      .map((l) => ({ to: l.args.to.toLowerCase() as Address, value: l.args.value }))
      .filter((l) => l.to !== this.firm.wallet.toLowerCase());
  }

  private async check(): Promise<void> {
    const sent = await this.transfers();
    for (const d of this.debts) {
      const got = sent.filter((t) => t.value === usdc(d.amount));
      expect(got.length, `${d.reference} was paid ${got.length} times`).toBeLessThanOrEqual(1);
      for (const t of got) expect(d.addresses).toContain(t.to);
    }
    expect(await w.balance(w.chain.contract)).toBe(0n);
    for (const p of await this.all()) if (this.next() < 0.3) await w.payout(this.firm, p.id);
  }

  /** When all is quiet and final, what we say is what the chain shows, and nothing waits for anything. */
  private async agree(): Promise<void> {
    const all = await w.until('everything to be over', async () => {
      const list = await this.all();
      return list.every((p) => p.final || p.state === 'draft' || p.state === 'expired') && list;
    });
    const sent = await this.transfers();
    const left = [...sent];
    for (const p of all) {
      const full = await w.payout(this.firm, p.id);
      if (p.state !== 'paid') {
        expect(full.lines.filter((l) => ['paid', 'seen', 'sending'].includes(l.state))).toEqual([]);
        continue;
      }
      expect(full.outcome).toBe('paid');
      const statement = await w.statement(this.firm, p.id);
      expect(statement.check).toMatchObject({ matches: true, differences: [] });
      for (const l of statement.lines) {
        const at = left.findIndex((t) => t.to === l.address.toLowerCase() && t.value === usdc(l.amount));
        if (l.state === 'returned' || l.state === 'refused') continue;
        expect(at, `${p.id} says that line ${l.line} is paid, and the chain has nothing left for it`).toBeGreaterThanOrEqual(0);
        left.splice(at, 1);
      }
    }
    // Every transfer to somebody we owe belongs to exactly one statement. What is left was paid outside the desk, one unit each.
    expect(left.filter((t) => t.value !== 1n)).toEqual([]);
    const open = await w.until('our transactions to be settled', async () => {
      const [row] = await w.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM relay_transactions WHERE NOT settled`;
      return row!.n === 0 && 'yes';
    });
    expect(open).toBe('yes');
    // A reference is taken exactly when it is paid.
    const paid = new Set(this.debts.filter((d) => sent.some((t) => t.value === usdc(d.amount))).map((d) => d.reference));
    const claims = async () =>
      (await w.sql<{ reference: string }[]>`SELECT reference FROM reference_claims WHERE firm_id = ${this.firm.id} ORDER BY reference`).map(
        (c) => c.reference,
      );
    // A draft may have an older list that was signed. It is free when the final block is past the end of that as well.
    await w.until('the last references to be free', async () => (await claims()).length <= paid.size);
    expect(await claims()).toEqual([...paid].sort());
    count('debts paid', paid.size);
    count('debts still open at the end', this.debts.length - paid.size);
    count('payouts paid', all.filter((p) => p.state === 'paid').length);
    count('payouts that ended without a payment', all.filter((p) => p.state !== 'paid' && p.state !== 'draft').length);
    // Told what became of it, once, and in the right order.
    for (const p of all.filter((x) => x.state === 'paid')) {
      const told = await w.until('the last webhook', async () => {
        const mine = w.events(this.firm).filter((e) => (e.data as { payout?: { id: string } }).payout?.id === p.id);
        return mine.some((e) => e.type === 'payout.final') && mine;
      });
      const kinds = [...new Map(told.map((e) => [e.id, e.type])).values()];
      expect(kinds.filter((k) => k === 'payout.final').length).toBe(1);
      expect(kinds.filter((k) => k === 'payout.paid').length).toBe(kinds.filter((k) => k === 'payout.reopened').length + 1);
      count('payouts told as paid, dropped by the chain and paid again', kinds.includes('payout.reopened') ? 1 : 0);
    }
  }
}

it(
  `${SEQUENCES} sequences: nobody is paid twice, every statement matches the chain, and nothing is stuck`,
  async () => {
    const failed: string[] = [];
    for (let seed = FIRST_SEED; seed < FIRST_SEED + SEQUENCES; seed++) {
      if ((await w.chain.client.getBlockNumber({ cacheTime: 0 })) > MOST_BLOCKS) await freshWorld();
      const sequence = new Sequence(seed);
      const started = Date.now();
      try {
        await sequence.run();
        process.stdout.write(`seed ${seed} ok, ${Math.round((Date.now() - started) / 1000)} s\n`);
      } catch (err) {
        const why = err instanceof Error ? err.message.slice(0, 1_500) : String(err);
        const facts = await sequence.facts().catch(String);
        failed.push([`SEED ${seed}`, ...sequence.log, why, facts].join('\n'));
        process.stdout.write(`seed ${seed} FAILED\n${failed.at(-1)}\n`);
        await w.chain.client.setAutomine(true);
        if (failed.length >= 5) break;
      }
    }
    expect(failed).toEqual([]);
  },
  SEQUENCES * 900_000,
);
