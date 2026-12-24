/**
 * A pretend exchange with our service in front of it, a network, a wallet, and one browser whose tabs share a memory. It counts exactly,
 * pays one signature once as the real one does, and can lose an answer, answer something else, get dearer, or say nothing.
 */
import type { VenueDeposit } from '@intafaced/contracts/protocol-venue-account';
import { vi, type Mock } from 'vitest';
import { add, dec, str, sub, type Scaled } from '../../../../data/decimal';
import type { MoneyDraft, MoneyReviewed } from '../../../plug/money';
import { bookOf, type Box } from './book';
import { rowOf } from './rows';
import { createSending, gone, outFacts, type Paid, type SendingDeps } from './send';

export const OWNER = '0x00000000000000000000000000000000000000a1';
export const T0 = Date.parse('2026-12-23T02:00:00.000Z');
const ok = <T>(data: T) => ({ ok: true as const, data });
const lost = { ok: false as const, reason: 'uncertain' as const, message: 'the connection was cut' };
const says = (code: string, message: string) => ({ ok: false as const, reason: 'refused' as const, status: 409, code, message });
/** Six digits after the point, as the network counts dollars. */
const UNIT = 10n ** 12n;
const word = (value: bigint) => `0x${value.toString(16).padStart(64, '0')}`;

interface Fast {
  chainId: number;
  network: string;
  token: string;
  tokenDecimals: number;
  networkFee: string;
  openingFee: string;
  sendFee: string;
  arrivalSeconds: number | null;
}
export const FAST: Fast = {
  chainId: 7,
  network: 'Fast Net',
  token: `0x${'77'.repeat(20)}`,
  tokenDecimals: 6,
  networkFee: '0.2',
  openingFee: '1',
  sendFee: '0.05',
  arrivalSeconds: 20,
};
interface Row {
  nonce: string;
  amount: string;
  destination: string;
  route: { chainId: number; networkFee: string; openingFee: string } | null;
  signed: boolean;
  withdrawn: boolean;
}
export interface Payout {
  readonly key: string;
  readonly nonce: string;
  readonly amount: string;
  readonly destination: string;
  readonly route: Row['route'];
  readonly networkFee: string;
  readonly beside: string;
  status: 'pending' | 'done' | 'failed';
}

export function world(start: { trading?: string; wallet?: string } = {}) {
  const state = {
    trading: dec(start.trading ?? '1000')! as Scaled,
    wallet: dec(start.wallet ?? '0')! as Scaled,
    gas: 10n ** 18n,
    gasPrice: (10n ** 9n) as bigint | null,
    networkFee: '1' as string | null,
    beside: null as string | null,
    fast: null as Fast[] | null,
    hides: [] as number[],
    limit: true,
    practice: false,
    margin: '0',
    submits: 0,
    prompts: 0,
    proofs: 0,
    connects: 0,
    submit: 'open' as 'open' | 'cut before' | 'cut after' | 'dearer',
    summary: true,
    list: true,
    settle: true,
    deposits: true,
    allowed: null as null | string,
    connected: true,
    proof: 'passkey' as 'passkey' | 'code' | 'none',
    approvalGood: true,
    wallet_: 'signs' as 'signs' | 'turns down' | 'lost after' | 'lost before',
    onWallet: null as null | (() => void),
    onSubmit: null as null | (() => void),
    keeps: true,
    node: true,
    door: `0x${'22'.repeat(20)}`,
    reverts: false,
    /** The exchange shows a payment at once. */
    shows: true,
  };
  const prepared = new Map<string, Row>();
  const paid: Payout[] = [];
  /** What another device sent, that this browser never wrote down. */
  const elsewhere: { nonce: string; amount: string; unanswered: boolean; askedAt: string }[] = [];
  const chain = { count: 4, sent: [] as { hash: string; units: bigint; count: number; to: string; failed: boolean }[] };
  const seen: VenueDeposit[] = [];
  const text = new Map<string, string>();
  const stamp = () => new Date().toISOString();
  const as = <T>(value: T) => ok({ venueId: 'sim', value, asOf: stamp() });
  const maybe = (value: string | null) => (value === null ? { known: false as const } : { known: true as const, value });

  const costs = (route: Row['route']) => {
    const fast = route && state.fast?.find((one) => one.chainId === route.chainId);
    return fast
      ? { networkFee: fast.networkFee, beside: str(add(dec(fast.openingFee)!, dec(fast.sendFee)!)) }
      : { networkFee: state.networkFee ?? '0', beside: state.beside ?? '0' };
  };
  const venue = {
    prepare: vi.fn(async ({ intent, stepUpApprovalId }: { intent: Row & { withdrawalKey: string }; stepUpApprovalId?: string | null }) => {
      const { withdrawalKey: key, amount, destination, route = null } = intent;
      const before = prepared.get(key);
      if (before && (before.amount !== amount || before.destination !== destination)) return says('idempotency.conflict', 'other terms');
      if (!before?.signed && (!stepUpApprovalId || !state.approvalGood)) return says('identity.step_up_required', 'confirm it again');
      const row = before ?? { nonce: String(100 + prepared.size), amount, destination, route, signed: false, withdrawn: false };
      prepared.set(key, row);
      return ok({
        actionKey: key,
        reused: before !== undefined,
        signed: row.signed,
        lastOutcome: null,
        prepared: {
          digest: `0x${key}`,
          nonce: row.nonce,
          venueClientOrderId: null,
          typedData: { domain: {}, types: {}, primaryType: 'x', message: {} },
          signer: { role: 'owner', address: OWNER },
        },
      });
    }),
    submit: vi.fn(async (key: string) => {
      state.submits += 1;
      state.onSubmit?.();
      if (state.submit === 'cut before') return lost;
      if (state.submit === 'dearer') return says('trade.venue_withdrawal_route_dearer', 'the fee went up');
      const row = prepared.get(key)!;
      if (row.withdrawn) return says('trade.venue_action_withdrawn', 'it was taken back');
      row.signed = true;
      // the exchange pays one signature once, however often it comes
      if (!paid.some((one) => one.key === key)) {
        const { networkFee, beside } = costs(row.route);
        const leaves = add(dec(row.amount)!, dec(beside)!);
        if (leaves > state.trading)
          return ok({ outcome: { definite: true, accepted: false, refusal: { code: 'insufficient_balance', detail: 'not enough' } } });
        state.trading = sub(state.trading, leaves);
        paid.push({
          key,
          nonce: row.nonce,
          amount: row.amount,
          destination: row.destination,
          route: row.route,
          networkFee,
          beside,
          status: 'pending',
        });
      }
      if (state.submit === 'cut after') return lost;
      return ok({ outcome: { definite: true, accepted: true, venueRef: '1', order: null, asOf: stamp() } });
    }),
    release: vi.fn(),
  };
  const listNow = () => [
    ...[...prepared.values()].flatMap((row) => {
      if (!row.signed) return [];
      const one = state.shows ? paid.find((each) => each.nonce === row.nonce) : undefined;
      const base = { nonce: row.nonce, asset: 'USDC-PERP', amount: row.amount, destination: row.destination, askedAt: stamp() };
      return one
        ? [{ ...base, status: one.status, fee: maybe(one.beside), networkFee: maybe(one.networkFee) }]
        : [{ ...base, status: 'pending' as const, fee: maybe(null), networkFee: maybe(null), unanswered: true as const }];
    }),
    ...elsewhere.map((one) => ({
      nonce: one.nonce,
      asset: 'USDC-PERP',
      amount: one.amount,
      destination: OWNER,
      askedAt: one.askedAt,
      status: 'pending' as const,
      fee: maybe(null),
      networkFee: maybe(null),
      ...(one.unanswered ? { unanswered: true as const } : {}),
    })),
  ];
  const termsNow = () => ({
    asset: 'USDC-PERP',
    fee: maybe(state.beside),
    networkFee: maybe(state.networkFee),
    arrivalSeconds: 300,
    arrivesOn: { chainId: 1, network: 'Main Net', token: `0x${'11'.repeat(20)}`, tokenDecimals: 6 },
    fast: state.fast,
  });
  const summaryNow = () => ({
    asset: 'USDC-PERP',
    equity: str(state.trading),
    free: str(state.trading),
    usedMargin: state.margin,
    ...(state.limit ? { withdrawable: str(state.trading) } : {}),
  });
  const route = () => ({
    chainId: 84_532,
    asset: 'USDC-PERP',
    token: `0x${'11'.repeat(20)}`,
    tokenDecimals: 6,
    address: state.door,
    minimum: '5',
    arrivalSeconds: 60,
  });
  const api = {
    call: vi.fn(async (record: { name: string }, { actionKey }: { actionKey: string }) => {
      if (record.name !== 'trade.venueAction.settle') throw new Error(record.name);
      if (!state.settle) return lost;
      const row = prepared.get(actionKey);
      if (!row) return says('trade.venue_action_unknown', 'no action of yours');
      if (!row.signed) {
        row.withdrawn = true;
        return ok({ state: 'never_sent', detail: null });
      }
      return ok({ state: 'waiting', detail: null });
    }),
  };
  const node = async (method: string): Promise<unknown> => {
    if (method === 'eth_getBalance') return word(state.gas);
    if (method === 'eth_getTransactionCount') return word(BigInt(chain.count));
    if (method === 'eth_getTransactionReceipt') {
      const last = chain.sent.at(-1);
      return last ? { status: last.failed ? '0x0' : '0x1', blockNumber: '0x1', logs: [] } : null;
    }
    if (method === 'eth_call') return word(state.wallet / UNIT);
    if (method === 'eth_estimateGas') return '0xfde8';
    if (method === 'eth_gasPrice') return state.gasPrice === null ? null : word(state.gasPrice);
    if (method === 'eth_getBlockByNumber') return { number: '0x1', timestamp: '0x1' };
    throw new Error(method);
  };
  const pay = vi.fn(async (to: { address: string }, _owner: string, units: bigint, count: number): Promise<Paid> => {
    state.prompts += 1;
    state.onWallet?.();
    if (state.wallet_ === 'turns down')
      return { is: 'no', refused: 'next.wallet_rejected', words: 'You turned it down in your wallet. Nothing left.' };
    if (state.wallet_ === 'lost before') return { is: 'lost' };
    // the network takes one payment under each number
    if (chain.count !== count)
      return { is: 'no', refused: 'wallet.chain', words: 'The network turned it down before it was sent. Nothing left.' };
    chain.count += 1;
    const hash = word(BigInt(0xabc000 + count));
    chain.sent.push({ hash, units, count, to: to.address, failed: state.reverts });
    if (!state.reverts) state.wallet -= units * UNIT;
    return state.wallet_ === 'lost after' ? { is: 'lost' } : { is: 'sent', hash };
  });
  /** The exchange has seen the payment and counts it. */
  const credit = (at = 0) => {
    const { hash, units } = chain.sent[at]!;
    const amount = str(units * UNIT);
    seen.push({
      depositRef: hash,
      txHash: hash,
      asset: 'USDC-PERP',
      amount,
      status: 'credited',
      confirmations: 1,
      required: 1,
      reason: null,
      seenAt: stamp(),
      explorerUrl: null,
    });
    state.trading = add(state.trading, units * UNIT);
  };
  const proofs: { target?: string | undefined; amount?: string | undefined; fields: Record<string, string> }[] = [];
  type Proof = { passkey: true } | { totpCode: string };
  const confirm: Mock<(api: unknown, request: (typeof proofs)[number], by: Proof) => Promise<unknown>> = vi.fn(
    async (_api, request, by) => {
      if (state.proof === 'none') return says('auth.mfa_required', 'no factor');
      if ('passkey' in by && state.proof === 'code')
        return { ok: false as const, reason: 'not_supported' as const, message: 'x', code: 'stepUp.no_passkey' };
      if ('totpCode' in by && by.totpCode !== '123456') return says('auth.mfa_invalid', 'wrong');
      state.proofs += 1;
      proofs.push(request);
      return ok({ stepUpApprovalId: `approval-${state.proofs}` });
    },
  );

  const queues = new Map<string, Promise<unknown>>();
  const locks = {
    async request(name: string, how: { ifAvailable?: boolean; signal?: AbortSignal }, turn: (lock: object | null) => Promise<unknown>) {
      if (how.ifAvailable && queues.has(name)) return turn(null);
      const before = queues.get(name) ?? Promise.resolve();
      let free = () => undefined as void;
      const mine = new Promise<void>((resolve) => (free = resolve));
      const after = before.then(() => mine);
      queues.set(name, after);
      const release = () => {
        free();
        if (queues.get(name) === after) queues.delete(name);
      };
      try {
        await Promise.race([
          before,
          new Promise((_, stop) => how.signal?.addEventListener('abort', () => stop(new DOMException('waited', 'AbortError')))),
        ]);
      } catch (error) {
        release();
        throw error;
      }
      try {
        return await turn({ name });
      } finally {
        release();
      }
    },
  };
  const box: Box = {
    get length() {
      return text.size;
    },
    key: (at) => [...text.keys()][at] ?? null,
    getItem: (key) => text.get(key) ?? null,
    setItem(key, value) {
      if (!state.keeps) throw new DOMException('full', 'QuotaExceededError');
      text.set(key, value);
    },
    removeItem: (key) => void text.delete(key),
  };
  const place = (where: 'trading' | 'wallet') => ({
    where,
    name: where,
    keptBy: '',
    address: null,
    value: str(state[where]),
    mayLeave: str(state[where]),
    stuck: [],
    read: 'known',
    at: Date.now(),
  });
  let pages = 0;
  const deps = (): SendingDeps => {
    const kept = bookOf(OWNER, box);
    const hides = (chainId: number) => state.hides.includes(chainId);
    return {
      api: () => api,
      acting: () => ({
        owner: OWNER,
        venue,
        sign: async () => {
          state.prompts += 1;
          state.onWallet?.();
          return state.wallet_ === 'turns down' ? { status: 'rejected' } : { status: 'signed', signature: '0x1' };
        },
        connect: async () => {
          state.connects += 1;
          state.connected = true;
          return { ok: true };
        },
        session: () => null,
        say: (words: string) => words,
      }),
      status: () => ({ venue: { id: 'sim', displayName: 'The Exchange', practice: state.practice }, chainId: 84_532 }),
      summary: async () => (state.summary ? as(summaryNow()) : lost),
      account: () => ({
        status: async () => (state.node ? ok({ enabled: true, available: true, test: true, chainId: 84_532, deposit: route() }) : lost),
        withdrawalTerms: async () => as(termsNow()),
        withdrawals: async () => (state.list ? as(listNow()) : lost),
        deposits: async () => (state.deposits ? as([...seen]) : lost),
      }),
      allowed: async () => {
        if (state.allowed) return says(state.allowed, `${state.allowed}: this wallet can’t be used here`);
        return state.connected ? ok({ live: true }) : says('protocol.venue_connection_none', 'connect first');
      },
      confirm,
      node: () => (state.node ? node : null),
      pay,
      hides,
      glance: {
        out: () => {
          const waits = gone('withdraw', kept.list(), listNow() as never, Date.now());
          return outFacts(summaryNow() as never, termsNow() as never, { waits, exchange: 'The Exchange', hides }) ?? { why: 'unread' };
        },
        in: () => ({
          coin: 'USDC',
          exchange: 'The Exchange',
          route: route(),
          network: 'Main Net',
          may: sub(state.wallet, gone('deposit', kept.list(), [], Date.now())),
          gas: { coin: 'ETH', has: state.gas },
        }),
        places: () => [place('trading'), place('wallet')],
      },
      moved: () => undefined,
      book: () => kept,
      locks,
      page: String((pages += 1)),
    } as never;
  };
  const kept = () => bookOf(OWNER, box).list();
  return {
    state,
    chain,
    seen,
    paid,
    prepared,
    elsewhere,
    confirm,
    proofs,
    text,
    credit,
    kept,
    /** Another tab, or the same one after a reload: nothing is shared but what the browser keeps. */
    tab: () => createSending(deps()),
    /** The newest move as a screen shows it. */
    row() {
      const one = kept()[0]!;
      const list: { nonce: string }[] = listNow();
      return rowOf(
        one,
        { out: list.find((each) => each.nonce === one.nonce) as never, in: seen.find((each) => each.txHash === one.tx) },
        Date.now(),
      );
    },
  };
}
export type World = ReturnType<typeof world>;
export type Tab = ReturnType<World['tab']>;

export const out = (amount: string | 'all' = '100'): MoneyDraft => ({ do: 'move', asset: 'USDC', amount, from: 'trading', to: 'wallet' });
export const into = (amount: string | 'all' = '50'): MoneyDraft => ({ do: 'move', asset: 'USDC', amount, from: 'wallet', to: 'trading' });
export async function reviewed(tab: Tab, draft: MoneyDraft = out()): Promise<MoneyReviewed> {
  const made = await tab.review(draft);
  if ('refused' in made) throw new Error(`${made.refused}: ${made.words}`);
  return made;
}
