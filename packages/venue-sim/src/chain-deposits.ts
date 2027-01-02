import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  encodeFunctionData,
  http,
  isHex,
  parseAbiItem,
  toHex,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem';
import { SCALE, compare, parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  depositAccountIn,
  venueDepositRef,
  type UserVenueAccount,
  type UserVenueDeposit,
  type UserVenueDepositRoute,
  type UserVenueWithdrawal,
} from '@intafaced/venue-contracts';

const TRANSFER = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
const TRANSFER_FN = parseAbiItem('function transfer(address to, uint256 value) returns (bool)');
const MINT_FN = parseAbiItem('function mint(address to, uint256 amount)');
const BALANCE_OF_FN = parseAbiItem('function balanceOf(address owner) view returns (uint256)');

/** How a withdrawal ended, and the payment that shows it. */
export interface WithdrawalEnd {
  readonly outcome: 'done' | 'failed';
  readonly txHash?: string;
}

/** What the watcher needs of an exchange that takes TEST dollars in from a wallet and pays them out to one. */
export interface ChainAccounts {
  readonly venue: { readonly id: string };
  readonly switches?: { readonly withdrawalsHeld: boolean };
  /** False: this transfer was credited before. */
  credit(
    account: UserVenueAccount,
    paid: { readonly asset: string; readonly amount: Amount; readonly ref: string; readonly run?: string },
  ): boolean;
  trackChainDeposit(account: UserVenueAccount, seen: Omit<UserVenueDeposit, 'seenAt' | 'explorerUrl'>, run?: string): void;
  /** Only where one wallet can have several accounts (`withDepositAccount`). */
  readonly namedRuns?: {
    /** Whether it still matters which account this transfer names. */
    asks(ref: string): boolean;
    /** Whether that account is this wallet's, wherever it stands now. */
    has(account: UserVenueAccount, run: string): boolean;
  };
  pendingWithdrawals(): readonly {
    readonly account: UserVenueAccount;
    readonly nonce: string;
    readonly withdrawal: UserVenueWithdrawal;
    readonly arrives: Amount;
    readonly submittedAt: Date;
  }[];
  settleWithdrawal(account: UserVenueAccount, nonce: string, end: WithdrawalEnd): boolean;
  /** Given once, when the watcher starts, to an exchange where another account can take the place of the one behind a wallet. */
  follows?(chain: ChainNow): void;
}

export interface ChainNow {
  /**
   * Reads the chain up to this moment. When it ends, every deposit that is in a block is credited or tracked. True: one of this owner's is sent and in
   * no block yet. It fails when the chain can't be read, because then nobody knows.
   */
  comingFrom(owner: string): Promise<boolean>;
}

const NOBODY = `0x${'0'.repeat(40)}`;

export interface DepositLog {
  readonly transactionHash: string;
  readonly logIndex: number;
  readonly from: string;
  readonly to: string;
  readonly value: bigint;
  readonly removed?: boolean;
  readonly blockNumber?: bigint;
  /** The account that the payment names. */
  readonly run?: string;
}

function minimumOf(route: UserVenueDepositRoute): Amount | null {
  return route.minimum === null || route.minimum === undefined ? null : parseAmount(route.minimum);
}

export function requiredConfirmations(route: UserVenueDepositRoute): number {
  const n = route.confirmations;
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 1 ? n : 1;
}

export function tokenUnitsToAmount(units: bigint, decimals: number): Amount {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) throw new Error(`token decimals must be 0 to 18, got ${decimals}`);
  return (units * (SCALE / 10n ** BigInt(decimals))) as Amount;
}

export function amountToTokenUnits(amount: Amount, decimals: number): bigint {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) throw new Error(`token decimals must be 0 to 18, got ${decimals}`);
  if (compare(amount, ZERO) <= 0) return 0n;
  return amount / (SCALE / 10n ** BigInt(decimals));
}

export function creditDepositLogs(
  sim: ChainAccounts,
  route: UserVenueDepositRoute,
  logs: readonly DepositLog[],
  head: bigint | null = null,
): { credited: string[]; replayed: string[]; confirming: string[]; notCredited: string[] } {
  const credited: string[] = [];
  const replayed: string[] = [];
  const confirming: string[] = [];
  const notCredited: string[] = [];
  const required = requiredConfirmations(route);
  const minimum = minimumOf(route);
  for (const log of logs) {
    if (log.removed) continue;
    if (log.to.toLowerCase() !== route.address.toLowerCase() || log.value <= 0n) continue;
    if (log.from.toLowerCase() === route.address.toLowerCase()) continue;
    // New TEST dollars made for the exchange itself are nobody's deposit.
    if (log.from.toLowerCase() === NOBODY) continue;
    const ref = venueDepositRef(route.chainId, log.transactionHash, log.logIndex);
    const account: UserVenueAccount = { venueId: sim.venue.id, owner: log.from.toLowerCase(), subAccount: null };
    const amount = tokenUnitsToAmount(log.value, route.tokenDecimals);
    const deep = head === null || log.blockNumber === undefined ? required : Number(head - log.blockNumber + 1n);
    const confirmations = Math.max(0, Math.min(deep, required));
    const seen = { depositRef: ref, txHash: log.transactionHash.toLowerCase(), asset: route.asset, amount, confirmations, required };
    const { run } = log;
    // Nobody confirmed it for the account that stands there now, so it isn't put there either: the person sees that it is credited nowhere.
    if (run !== undefined && !sim.namedRuns?.has(account, run)) {
      sim.trackChainDeposit(account, { ...seen, status: 'not_credited', reason: null });
      notCredited.push(ref);
      continue;
    }
    if (minimum !== null && compare(amount, minimum) < 0) {
      sim.trackChainDeposit(account, { ...seen, status: 'not_credited', reason: 'below_minimum' }, run);
      notCredited.push(ref);
      continue;
    }
    if (confirmations < required) {
      sim.trackChainDeposit(account, { ...seen, status: 'confirming', reason: null }, run);
      confirming.push(ref);
      continue;
    }
    if (sim.credit(account, { asset: route.asset, amount, ref, ...(run === undefined ? {} : { run }) })) credited.push(ref);
    else replayed.push(ref);
    sim.trackChainDeposit(account, { ...seen, status: 'credited', reason: null }, run);
  }
  return { credited, replayed, confirming, notCredited };
}

export interface RawLog {
  readonly transactionHash: string | null;
  readonly logIndex: number | null;
  readonly blockNumber: bigint | null;
}

export function completeLogs<L extends RawLog>(
  logs: readonly L[],
  fromBlock: bigint,
  head: bigint,
): { complete: L[]; nextFromBlock: bigint } {
  const complete: L[] = [];
  let retryFrom: bigint | null = null;
  for (const l of logs) {
    if (l.transactionHash != null && l.logIndex != null) {
      complete.push(l);
      continue;
    }
    const b = l.blockNumber ?? fromBlock;
    if (retryFrom === null || b < retryFrom) retryFrom = b;
  }
  return { complete, nextFromBlock: retryFrom ?? head + 1n };
}

export interface WithdrawalPayer {
  head(): Promise<bigint>;
  holds(): Promise<bigint>;
  /** Makes that many new TEST dollars for the exchange, where it stands for them itself. */
  make?(units: bigint): Promise<void>;
  send(to: string, units: bigint): Promise<string>;
  receipt(hash: string): Promise<boolean | null>;
  find(to: string, units: bigint, fromBlock: bigint): Promise<readonly string[]>;
}

export const LOST_PAYMENT_AFTER_MS = 60_000;

export interface WithdrawalPayment {
  readonly to: string;
  readonly units: bigint;
  readonly fromBlock: bigint;
  readonly sentAt: Date;
  hash: string | null;
}

/** Where the payments are written down. One that outlives a restart keeps a withdrawal from being paid twice. */
export interface PaymentBook {
  get(key: string): WithdrawalPayment | undefined;
  set(key: string, payment: WithdrawalPayment): unknown;
  values(): Iterable<WithdrawalPayment>;
}

export async function payPendingWithdrawals(
  sim: ChainAccounts,
  route: UserVenueDepositRoute,
  payer: WithdrawalPayer,
  paid: PaymentBook,
  now: Date,
  settleAfterMs: number,
  onError: (nonce: string, err: unknown) => void = () => undefined,
): Promise<{ done: string[]; failed: string[] }> {
  const done: string[] = [];
  const failed: string[] = [];
  if (sim.switches?.withdrawalsHeld) return { done, failed };
  for (const pending of sim.pendingWithdrawals()) {
    if (pending.withdrawal.asset !== route.asset) continue;
    if (now.getTime() - pending.submittedAt.getTime() < settleAfterMs) continue;
    const key = `${pending.account.owner}/${pending.account.subAccount ?? ''}#${pending.nonce}`;
    try {
      let payment = paid.get(key);
      if (!payment) {
        const units = amountToTokenUnits(pending.arrives, route.tokenDecimals);
        const destination = pending.withdrawal.destination;
        if (!destination || units <= 0n) {
          if (sim.settleWithdrawal(pending.account, pending.nonce, { outcome: 'failed' })) failed.push(pending.nonce);
          continue;
        }
        const holds = await payer.holds();
        if (holds < units) await payer.make?.(units - holds);
        if (holds < units && (await payer.holds()) < units) continue;
        payment = { to: destination, units, fromBlock: await payer.head(), sentAt: now, hash: null };
        paid.set(key, payment);
        payment.hash = await payer.send(destination, units);
        paid.set(key, payment);
      }
      if (payment.hash === null) {
        const claimed = new Set([...paid.values()].map((p) => p.hash).filter((h): h is string => h !== null));
        const found = (await payer.find(payment.to, payment.units, payment.fromBlock)).find((h) => !claimed.has(h));
        if (found === undefined) {
          if (now.getTime() - payment.sentAt.getTime() < LOST_PAYMENT_AFTER_MS) continue;
          if (sim.settleWithdrawal(pending.account, pending.nonce, { outcome: 'failed' })) failed.push(pending.nonce);
          continue;
        }
        payment.hash = found;
        paid.set(key, payment);
      }
      const ok = await payer.receipt(payment.hash);
      if (ok === null) {
        // Until this one has left, what the exchange holds still counts its dollars: the next one paid from them would bounce.
        if (now.getTime() - payment.sentAt.getTime() < LOST_PAYMENT_AFTER_MS) break;
        continue;
      }
      if (!sim.settleWithdrawal(pending.account, pending.nonce, { outcome: ok ? 'done' : 'failed', txHash: payment.hash })) continue;
      (ok ? done : failed).push(pending.nonce);
    } catch (err) {
      onError(pending.nonce, err);
    }
  }
  return { done, failed };
}

export interface ChainDepositsOptions {
  readonly sim: ChainAccounts;
  readonly route: UserVenueDepositRoute;
  readonly rpcUrl: string;
  readonly intervalMs?: number;
  readonly maxIdleMs?: number;
  readonly settleAfterMs?: number;
  /** Left out: a restart forgets them. */
  readonly paid?: PaymentBook;
  /** Whether the exchange makes the TEST dollars it pays out and doesn't hold: play money begins with an amount nobody paid in. */
  readonly makesDollars?: boolean;
  /** Only the practice server can identify its own TEST wallets and remember which receipts have been covered. */
  readonly feeCoins?: {
    eligible(address: string): Promise<boolean>;
    get(ref: string): number | 'done' | undefined;
    set(ref: string, state: number | 'done'): void;
  };
  readonly clock?: () => Date;
  readonly log?: (line: Record<string, unknown>) => void;
}

/** Whether a transaction that is in no block yet pays this owner's dollars to the exchange: their own, or one that somebody sends for them. */
function paysIn({ from, input }: { readonly from: string; readonly input: string }, owner: string, exchange: string): boolean {
  const names = (address: string) => input.toLowerCase().includes(address.slice(2).toLowerCase());
  return names(exchange) && (from.toLowerCase() === owner.toLowerCase() || names(owner));
}

/** 0.001 of the network's coin: enough for several transfers. */
const FEE_COINS = 10n ** 15n;

/** How many blocks one look for paid wallets covers. All in one answer is more than the client takes once the chain is some weeks old. */
const FEE_BLOCKS = 1_000n;

export async function startChainDeposits(opts: ChainDepositsOptions): Promise<() => void> {
  const host = new URL(opts.rpcUrl).hostname;
  if (!['127.0.0.1', 'localhost', '[::1]', '::1'].includes(host)) {
    throw new Error(`the TEST venue watches a loopback chain only, not ${opts.rpcUrl}`);
  }
  const transport = http(opts.rpcUrl);
  const client = createPublicClient({ transport }) as PublicClient;
  const pool = createTestClient({ mode: 'anvil', transport });
  const depositAddress = opts.route.address as Address;
  const token = opts.route.token as Address;
  const prepareChain = async () => {
    const chainId = await client.getChainId();
    if (chainId !== opts.route.chainId) throw new Error(`the TEST chain at ${opts.rpcUrl} is chain ${chainId}, not ${opts.route.chainId}`);
    const version = String(await client.request({ method: 'web3_clientVersion' } as never));
    if (!/anvil/i.test(version)) throw new Error(`the TEST venue pays from an impersonated address on anvil only, not ${version}`);
    await client.request({ method: 'anvil_impersonateAccount', params: [depositAddress] } as never);
    await client.request({ method: 'anvil_setBalance', params: [depositAddress, toHex(10n ** 20n)] } as never);
  };
  let chainReady = false;
  const wallet = createWalletClient({ transport, account: depositAddress });
  const payer: WithdrawalPayer = {
    head: () => client.getBlockNumber(),
    holds: () =>
      client.readContract({
        address: token,
        abi: [BALANCE_OF_FN],
        functionName: 'balanceOf',
        args: [depositAddress],
      }),
    async find(to, units, from) {
      const logs = await client.getLogs({
        address: token,
        event: TRANSFER,
        args: { from: depositAddress, to: to as Address },
        fromBlock: from,
      });
      return logs.filter((l) => l.args.value === units && !l.removed && l.transactionHash).map((l) => l.transactionHash as string);
    },
    async send(to, units) {
      return wallet.sendTransaction({
        chain: null,
        to: token,
        data: encodeFunctionData({ abi: [TRANSFER_FN], functionName: 'transfer', args: [to as Address, units] }),
      });
    },
    ...(opts.makesDollars
      ? {
          async make(units: bigint) {
            const hash = await wallet.sendTransaction({
              chain: null,
              to: token,
              data: encodeFunctionData({ abi: [MINT_FN], functionName: 'mint', args: [depositAddress, units] }),
            });
            await client.waitForTransactionReceipt({ hash, pollingInterval: 100, timeout: 20_000 });
          },
        }
      : {}),
    async receipt(hash) {
      try {
        const r = await client.getTransactionReceipt({ hash: hash as Hex });
        return r.status === 'success';
      } catch {
        return null;
      }
    },
  };
  // One path for dollars received from a wallet and from Trading. Never make an account by looking up a destination.
  const fees = opts.makesDollars && opts.route.asset === 'USDC' ? opts.feeCoins : undefined;
  let feeFrom = 0n;
  const coverFees = async (head: bigint) => {
    if (!fees) return;
    // Every start reads the whole chain before anybody is let in. Asked for each transfer, a few thousand of them to a few wallets took ten seconds.
    const eligible = new Map<string, boolean>();
    // A piece that is done is never read again, so a payment sends the next look back to the start of its own piece only.
    while (feeFrom <= head) {
      const upTo = head - feeFrom < FEE_BLOCKS ? head : feeFrom + FEE_BLOCKS - 1n;
      const logs = await client.getLogs({ address: token, event: TRANSFER, strict: true, fromBlock: feeFrom, toBlock: upTo });
      const { complete, nextFromBlock } = completeLogs(logs, feeFrom, upTo);
      for (const event of complete) {
        const { from, to, value } = event.args;
        if (event.blockNumber == null) return;
        if (
          event.removed ||
          value <= 0n ||
          from === to ||
          from === NOBODY ||
          to === NOBODY ||
          to.toLowerCase() === depositAddress.toLowerCase()
        )
          continue;
        const ref = venueDepositRef(opts.route.chainId, event.transactionHash, event.logIndex);
        const kept = fees.get(ref);
        if (kept === 'done') continue;
        if (!eligible.has(to)) eligible.set(to, await fees.eligible(to));
        if (!eligible.get(to)) continue;
        // Wait out any pending payment. Fix the sender nonce before reading the balance, so even a payment
        // mined between the two reads cannot give us a second nonce to spend against an old balance.
        const nonce = await client.getTransactionCount({ address: depositAddress });
        if ((await client.getTransactionCount({ address: depositAddress, blockTag: 'pending' })) !== nonce) return;
        // A TEST provider wallet can only spend its coins by sending a transaction. If the reply was lost,
        // either it still holds the coins or its own nonce has moved. A withdrawal can also advance the venue's nonce.
        const outgoing = await client.getTransactionCount({ address: to });
        if (
          (kept === undefined || kept === outgoing) &&
          (await client.getBalance({ address: to })) < FEE_COINS / 2n &&
          (await client.readContract({ address: token, abi: [BALANCE_OF_FN], functionName: 'balanceOf', args: [to] })) > 0n
        ) {
          fees.set(ref, outgoing);
          const hash = await wallet.sendTransaction({ chain: null, to, value: FEE_COINS, nonce });
          opts.log?.({ msg: 'test-venue.network_fee_sent', label: 'TEST', ref, hash });
          return; // Reconcile this receipt on the next tick, including after a restart.
        }
        fees.set(ref, 'done');
      }
      feeFrom = nextFromBlock;
      if (nextFromBlock <= upTo) return;
    }
  };
  const clock = opts.clock ?? (() => new Date());
  const log = opts.log ?? (() => undefined);
  const baseMs = opts.intervalMs ?? 1000;
  const maxIdleMs = opts.maxIdleMs ?? (opts.intervalMs !== undefined ? baseMs : Math.max(baseMs, 4_000));
  let delayMs = baseMs;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const paid: PaymentBook = opts.paid ?? new Map<string, WithdrawalPayment>();
  let fromBlock = 0n;
  const waiting = new Map<string, DepositLog>();
  let running = false;
  const schedule = () => {
    if (stopped) return;
    timer = setTimeout(() => {
      timer = null;
      void tick().then(schedule);
    }, delayMs);
    timer.unref?.();
  };
  /** The log says who paid. Which of their accounts it was confirmed for stands only in the transaction. */
  const runNamedBy = async ({ transactionHash: hash, value }: DepositLog): Promise<string | null> => {
    if (!isHex(hash)) throw new Error(`a transaction is told by its hash, not ${JSON.stringify(hash)}`);
    const { input } = await client.getTransaction({ hash });
    return depositAccountIn(input, encodeFunctionData({ abi: [TRANSFER_FN], functionName: 'transfer', args: [depositAddress, value] }));
  };
  /** Credits or tracks what is in a block by now. `whole`: nothing up to `head` is left unread. */
  const scan = async () => {
    let active = false;
    if (!chainReady) {
      await prepareChain();
      chainReady = true;
    }
    // Left to itself the client gives the same number for four seconds.
    const head = await client.getBlockNumber({ cacheTime: 0 });
    if (head >= fromBlock) {
      const logs = await client.getLogs({
        address: token,
        event: TRANSFER,
        args: { to: depositAddress },
        fromBlock,
        toBlock: head,
      });
      if (logs.length > 0 || waiting.size > 0) active = true;
      const { complete, nextFromBlock } = completeLogs(logs, fromBlock, head);
      const fresh: DepositLog[] = complete.map((l) => ({
        transactionHash: l.transactionHash as string,
        logIndex: l.logIndex as number,
        from: l.args.from ?? '',
        to: l.args.to ?? '',
        value: l.args.value ?? 0n,
        removed: l.removed,
        ...(l.blockNumber != null ? { blockNumber: l.blockNumber } : {}),
      }));
      const refOf = (l: DepositLog) => venueDepositRef(opts.route.chainId, l.transactionHash, l.logIndex);
      // Before anything is credited: when one of them can't be read, none of these blocks counts as read, and the next look begins with them again.
      for (const [i, l] of fresh.entries()) {
        const run = opts.sim.namedRuns?.asks(refOf(l)) ? await runNamedBy(l) : null;
        if (run !== null) fresh[i] = { ...l, run };
      }
      for (const l of fresh) waiting.delete(refOf(l));
      const result = creditDepositLogs(opts.sim, opts.route, [...waiting.values(), ...fresh], head);
      const still = new Set(result.confirming);
      for (const l of [...waiting.values(), ...fresh]) {
        const ref = refOf(l);
        if (still.has(ref)) waiting.set(ref, l);
        else waiting.delete(ref);
      }
      if (waiting.size > 0) active = true;
      if (result.credited.length) log({ msg: 'test-venue.deposit_credited', label: 'TEST', refs: result.credited });
      if (result.notCredited.length) log({ msg: 'test-venue.deposit_not_credited', label: 'TEST', refs: result.notCredited });
      fromBlock = nextFromBlock;
    }
    return { head, active, whole: fromBlock === head + 1n };
  };
  /** One after the other: two at once would each go on from the same block. */
  let last: Promise<unknown> = Promise.resolve();
  const scanned = (): ReturnType<typeof scan> => {
    const mine = last.then(scan);
    last = mine.catch(() => undefined);
    return mine;
  };
  const comingFrom = async (owner: string): Promise<boolean> => {
    // The pool comes first: what leaves it after this look is in a block that the scan reads. One that waits for another number of its wallet
    // (`queued`) isn't on its way and may never be, so nobody is held up by it.
    const { pending } = await pool.getTxpoolContent();
    const { whole } = await scanned();
    if (!whole) throw new Error('the TEST chain could not be read to its end');
    return Object.values(pending).some((sent) => Object.values(sent).some((one) => paysIn(one, owner, depositAddress)));
  };
  const tick = async () => {
    if (running) return;
    running = true;
    let active = false;
    try {
      const { head, ...seen } = await scanned();
      active = seen.active;
      if (opts.sim.pendingWithdrawals().length > 0) {
        active = true;
        const settled = await payPendingWithdrawals(opts.sim, opts.route, payer, paid, clock(), opts.settleAfterMs ?? 4000, (nonce, err) =>
          log({ msg: 'test-venue.withdrawal_payment_error', label: 'TEST', nonce, detail: (err as Error).message }),
        );
        if (settled.done.length || settled.failed.length) log({ msg: 'test-venue.withdrawals_settled', label: 'TEST', ...settled });
      }
      await coverFees(head);
    } catch (err) {
      log({ msg: 'test-venue.chain_unreachable', label: 'TEST', detail: (err as Error).message });
    } finally {
      running = false;
      delayMs = active ? baseMs : Math.min(delayMs * 2, maxIdleMs);
    }
  };
  opts.sim.follows?.({ comingFrom });
  await tick();
  schedule();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    timer = null;
  };
}
