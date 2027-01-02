/**
 * A pretend exchange with our service in front of it, a network, a wallet, and one browser whose tabs share a memory. It counts exactly,
 * pays one signature once as the real one does, and can lose an answer, answer something else, get dearer, or say nothing.
 */
import type { VenueDeposit } from '@intafaced/contracts/protocol-venue-account';
import { decodeFunctionData, parseAbi } from 'viem';
import { vi, type Mock } from 'vitest';
import { add, dec, str, sub, type Scaled } from '../../../../data/decimal';
import { LOST } from '../../../../features/protocol/embedded-wallet/nothing-sent';
import type { SendResult } from '../../../../features/protocol/embedded-wallet/provider-client';
import type { Called } from '../../../../features/protocol/embedded-wallet/what-became';
import { asksOver, blockLike } from '../../../../features/protocol/embedded-wallet/what-became.testkit';
import { doorIn, type SignRequest, type SignResult } from '../../../../features/protocol/plain';
import { withdraw } from '../../../../features/trade/venue/approvals.testkit';
import type { MoneyDraft, MoneyReviewed } from '../../../plug/money';
import { press } from '../../pay/asked';
import { handsIn, type ByUs } from './by-us';
import { CONFIRM_IN_BROWSER } from '../../../../shared/passkeys-here';
import { bookOf, type Box } from './book';
import type { Purse } from './person';
import { rowOf } from './rows';
import { createSending, gone, outFacts, type Call, type Paid, type Passed, type SendingDeps } from './send';

export const OWNER = '0x00000000000000000000000000000000000000a1';
const reads = (value: string) => ({ read: () => value });
export const pressBrought: NonNullable<SendingDeps['press']> = (work) =>
  press({ userId: reads('sam'), address: reads(OWNER), brought: reads('MetaMask') }, ({ left }) => work(left));
/** Where Spending takes this person's dollars in. */
export const TILL = `0x${'5e'.repeat(20)}`;
export const FRIEND = '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed';
export const DOLLAR = `0x${'11'.repeat(20)}`;
export const T0 = Date.parse('2026-12-23T02:00:00.000Z');
const ok = <T>(data: T) => ({ ok: true as const, data });
const lost = { ok: false as const, reason: 'uncertain' as const, message: 'the connection was cut' };
const says = (code: string, message: string) => ({ ok: false as const, reason: 'refused' as const, status: 409, code, message });
/** Six digits after the point, as the network counts dollars. */
const UNIT = 10n ** 12n;
const word = (value: bigint) => `0x${value.toString(16).padStart(64, '0')}`;

/** External: Circle's own contract that takes the money and sends it on. */
const OVER_CIRCLE = parseAbi([
  'struct Took { uint256 amount; uint256 authValidAfter; uint256 authValidBefore; bytes32 authNonce; uint8 v; bytes32 r; bytes32 s; }',
  'struct Burn { uint256 amount; uint32 destinationDomain; bytes32 mintRecipient; bytes32 destinationCaller; uint256 maxFee; uint32 minFinalityThreshold; bytes hookData; }',
  'function batchDepositForBurnWithAuth(Took took, Burn burn)',
]);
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
  chainId: 43_114,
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

export function world(start: { trading?: string; wallet?: string; spending?: string } = {}) {
  const state = {
    trading: dec(start.trading ?? '1000')! as Scaled,
    wallet: dec(start.wallet ?? '0')! as Scaled,
    spending: dec(start.spending ?? '0')! as Scaled,
    /** What Spending keeps of a payment. Null: it doesn't say. */
    keeps_: '0' as string | null,
    till: TILL,
    bank: 'open' as 'open' | 'cut before' | 'cut halfway' | 'cut after' | 'asks who' | 'locked' | 'down',
    /** How far the network is, and the network that a withdrawal arrives on. */
    /** Three blocks lie on the one that everything is in, so nothing takes it back. */
    block: 4,
    outOn: 1,
    gas: 10n ** 18n,
    /** What one ETH is worth. Null: nobody says. */
    price: '2000' as string | null,
    /** Coins in the wallet that only call themselves a dollar. */
    namesakes: [] as { asset: string; amount: string }[],
    gasPrice: (10n ** 9n) as bigint | null,
    /** What the form is told that the network takes of its own coin. Undefined: still being read. `unasked`: this page can’t ask. */
    ownFee: 'unasked' as string | null | undefined,
    /** For whom the form asked it. */
    ownFeeTo: null as string | null,
    networkFee: '1' as string | null,
    beside: null as string | null,
    fast: null as Fast[] | null,
    hides: [] as number[],
    limit: true,
    /** Why no more may leave, in the exchange's own sentences. */
    says: [] as string[],
    practice: false,
    /** Where the exchange says it takes dollars in, beside what kind it is. */
    takesIn: false,
    /** The exchange reads in a payment which account it is for. */
    names: false,
    /** The wallet is the one we made for them. */
    ours: true,
    /** Our service says what became of what that wallet signed. */
    tells: true,
    margin: '0',
    /** The open trades. Null: the exchange doesn't list them now. */
    trades: [] as { marginMode: 'cross' | 'isolated'; size: string }[] | null,
    submits: 0,
    prompts: 0,
    proofs: 0,
    /** Whether the service wants to hear once more who they are before money leaves. */
    asksWho: true,
    connects: 0,
    submit: 'open' as 'open' | 'cut before' | 'cut after' | 'dearer',
    prepareFail: null as null | { code: string; message: string; afterApproval?: boolean },
    summary: true,
    list: true,
    settle: true,
    /** It was asked of an exchange that we no longer trade on. */
    isElsewhere: false,
    deposits: true,
    /** Somebody asks the exchange what came in. */
    onDeposits: null as null | (() => void),
    allowed: null as null | string,
    connected: true,
    proof: 'passkey' as 'passkey' | 'code' | 'none',
    approvalGood: true,
    wallet_: 'signs' as 'signs' | 'turns down' | 'no passkeys' | 'had it' | 'lost after' | 'lost before',
    onWallet: null as null | (() => void),
    onPermit: null as null | (() => void),
    onSubmit: null as null | (() => void),
    keeps: true,
    node: true,
    /** The network answers for older blocks too, so whatever has a number can be found there. */
    keepsBlocks: true,
    /** Nobody reads the wallet on that network: it doesn't answer, or it says itself that it is on another one. */
    away: null as null | 'silent' | 'switched',
    door: `0x${'22'.repeat(20)}`,
    reverts: false,
    /** Money goes in over Circle, which keeps so much of it. Null: by a plain transfer. */
    circle: null as string | null,
    /** The exchange shows a payment at once. */
    shows: true,
    known: { to: [] as string[], whole: true },
    contract: false as boolean | null,
    /** The addresses nobody has a key for. Null: that list couldn't be loaded. */
    nobodys: [] as string[] | null,
    verified: true as boolean | null,
    frozen: false as boolean | null,
    /** Why svc-money lets nothing leave the wallet now. */
    holds: null as string | null,
    /** Why nothing goes into Spending: they stopped payments. */
    stopped: null as string | null,
    /** Their own protected account, known to them for a day. */
    protectedAt: null as string | null,
    /** Somebody lists what leaves the wallet. */
    lists: true,
    /** What else left the wallet, from another device. */
    others: [] as Passed[],
    terms: 'agreed' as 'agreed' | 'needed' | 'unset' | 'unread',
    version: 'v1',
  };
  const prepared = new Map<string, Row>();
  const paid: Payout[] = [];
  /** What another device sent, that this browser never wrote down. */
  const elsewhere: { nonce: string; amount: string; unanswered: boolean; askedAt: string }[] = [];
  const chain = {
    count: 4,
    sent: [] as {
      hash: string;
      units: bigint;
      count: number;
      to: string;
      token: string | null;
      data: string;
      at: number;
      failed: boolean;
    }[],
  };
  const seen: VenueDeposit[] = [];
  /** What Spending paid out, by the id it was asked under, and what it has seen come in. */
  const bank = {
    paid: new Map<string, { id: string; amount: string; direction: string; status: 'opening' | 'sent'; deliveryTx: string | null }>(),
    came: [] as { txHash: string; status: 'pending' | 'available'; amount: Scaled }[],
    asked: 0,
  };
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
    prepare: vi.fn(
      async ({
        intent,
        stepUpApprovalId,
      }: {
        intent: Row & { withdrawalKey: string; asset?: string };
        stepUpApprovalId?: string | null;
      }) => {
        if (state.prepareFail && (!state.prepareFail.afterApproval || stepUpApprovalId))
          return {
            ok: false as const,
            reason: 'uncertain' as const,
            status: 503,
            code: state.prepareFail.code,
            message: state.prepareFail.message,
          };
        const { withdrawalKey: key, amount, destination, route = null } = intent;
        const before = prepared.get(key);
        if (before && (before.amount !== amount || before.destination !== destination)) return says('idempotency.conflict', 'other terms');
        if (state.asksWho && !before?.signed && (!stepUpApprovalId || !state.approvalGood))
          return says('identity.step_up_required', 'confirm it again');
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
            typedData: withdraw(destination, amount, route, intent.asset),
            signer: { role: 'owner', address: OWNER },
          },
        });
      },
    ),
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
        ? [
            {
              ...base,
              ...(one.status === 'done' ? { txHash: word(BigInt(0xeee000) + BigInt(one.nonce)) } : {}),
              status: one.status,
              fee: maybe(one.beside),
              networkFee: maybe(one.networkFee),
            },
          ]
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
    arrivesOn: { chainId: state.outOn, network: 'Main Net', token: `0x${'11'.repeat(20)}`, tokenDecimals: 6 },
    fast: state.fast,
  });
  const summaryNow = () => ({
    asset: 'USDC-PERP',
    equity: str(state.trading),
    free: str(state.trading),
    usedMargin: state.margin,
    ...(state.limit ? { withdrawable: str(state.trading) } : {}),
    ...(state.says.length ? { heldBack: state.says.map((words) => ({ what: 'order', symbol: 'ETH-PERP', upTo: null, words })) } : {}),
  });
  const route = () => ({
    chainId: 84_532,
    asset: 'USDC-PERP',
    token: DOLLAR,
    tokenDecimals: 6,
    address: state.door,
    minimum: '5',
    arrivalSeconds: 60,
    ...(state.names ? { namesAccount: true as const } : {}),
  });
  /** As the exchange says it: over Circle it stands under a name of its own, beside no plain way in. */
  const waysIn = () => {
    if (state.circle === null) return { deposit: route() };
    const circle = { fee: state.circle, domain: 19, forwarder: `0x${'f0'.repeat(20)}`, tokenName: 'USD Coin', tokenVersion: '2' };
    return { deposit: null, circleDeposit: { ...route(), circle } };
  };
  /** What the wallet let Circle take, and the numbers the coin has seen. */
  const permits: Extract<SignRequest, { kind: 'typedData' }>['typedData'][] = [];
  const taken = new Set<string>();
  const api = {
    call: vi.fn(async (record: { name: string }, input: { actionKey: string; version?: string }) => {
      const { actionKey } = input;
      if (record.name.startsWith('bank.')) return bankSays(record.name, input as never);
      if (record.name === 'protocol.representation.status') {
        if (state.terms === 'unread') return lost;
        if (state.terms === 'unset') return says('compliance.representation_unset', 'not published');
        const { version } = state;
        const accepted = state.terms === 'agreed';
        return ok({ version, text: 'It is my own money.', message: `I agree to ${version}`, accepted, acceptedAt: null });
      }
      if (record.name === 'protocol.representation.accept') {
        if (input.version !== state.version) return says('compliance.representation_version_stale', 'it changed');
        state.terms = 'agreed';
        return ok({ address: OWNER, version: state.version, acceptedAt: stamp() });
      }
      if (record.name !== 'trade.venueAction.settle') throw new Error(record.name);
      if (!state.settle) return lost;
      const row = prepared.get(actionKey);
      if (!row) return says('trade.venue_action_unknown', 'no action of yours');
      if (state.isElsewhere) return ok({ state: 'elsewhere', detail: null });
      if (!row.signed) {
        row.withdrawn = true;
        return ok({ state: 'never_sent', detail: null });
      }
      return ok({ state: 'waiting', detail: null });
    }),
  };
  interface Ask {
    moveId: string;
    amount: string;
    wallet: string;
    direction: string;
    walletSignature: string;
    stepUpApprovalId?: string;
  }
  /** The bank writes a payment down, takes it from its book, and pays it. Under the same id it does each of these once. */
  function bankSays(name: string, ask: Ask) {
    if (state.bank === 'down') return lost;
    if (name === 'bank.ownMoves.message') return ok({ message: `pay ${ask.amount} to ${ask.wallet} for ${ask.moveId}` });
    if (name === 'bank.ownMoves.list') return ok([...bank.paid.values()]);
    if (name !== 'bank.ownMoves.toWallet') throw new Error(name);
    bank.asked += 1;
    if (ask.wallet !== OWNER) return says('bank.wallet_delivery_unproven', 'another wallet');
    if (state.bank === 'cut before') return lost;
    if (state.bank === 'locked') return says('bank.account_locked', 'Your account is locked.');
    if (state.bank === 'asks who' && !ask.stepUpApprovalId) return says('bank.step_up_missing', 'confirm it');
    const amount = dec(ask.amount)!;
    let one = bank.paid.get(ask.moveId);
    if (one && one.amount !== ask.amount) return says('bank.own_move_conflict', 'other terms');
    if (!one) {
      if (amount > state.spending) return says('bank.own_move_above_free', 'TEST partner reports less');
      bank.paid.set(
        ask.moveId,
        (one = { id: ask.moveId, amount: ask.amount, direction: ask.direction, status: 'opening', deliveryTx: null }),
      );
      state.spending = sub(state.spending, amount);
    }
    if (state.bank === 'cut halfway') return says('bank.partner_reply_lost', 'ask again');
    if (one.status === 'opening') {
      Object.assign(one, { status: 'sent', deliveryTx: word(BigInt(0xbbb000 + bank.paid.size)) });
      state.wallet = add(state.wallet, amount);
    }
    return state.bank === 'cut after' ? lost : ok({ ...one });
  }
  const tillNow = (rows: Parameters<typeof gone>[1]) => ({
    coin: 'USDC',
    may: sub(state.spending, gone('spending', rows, [], Date.now())),
    fee: state.keeps_ === null ? null : dec(state.keeps_),
    door: { chainId: 84_532, network: 'Base Sepolia', token: DOLLAR, decimals: 6, address: state.till, blocks: 12 },
    takes: 60,
    mined: 5,
  });
  const node = async (method: string, params: unknown[]): Promise<unknown> => {
    if (method === 'eth_chainId') return word(84_532n);
    if (method === 'eth_blockNumber') return word(BigInt(state.block));
    if (method === 'eth_getBalance') return word(state.gas);
    // Everything it sent went into the first block.
    if (method === 'eth_getTransactionCount' && !state.keepsBlocks && !['latest', 'pending'].includes(String(params[1]))) return null;
    if (method === 'eth_getTransactionCount') return word(BigInt(chain.count - (params[1] === '0x0' ? chain.sent.length : 0)));
    if (method === 'eth_getTransactionByHash') return null;
    if (method === 'eth_getTransactionReceipt') {
      const last = chain.sent.find((one) => one.hash === params[0]);
      const others = [...[...bank.paid.values()].map((one) => one.deliveryTx), ...listNow().map((one) => 'txHash' in one && one.txHash)];
      const at = { transactionHash: params[0], blockNumber: '0x1', blockHash: blockLike(1).hash, logs: [] };
      if (!last && others.includes(params[0] as string)) return { status: '0x1', ...at };
      return last ? { status: last.failed ? '0x0' : '0x1', ...at } : null;
    }
    if (method === 'eth_call') return word(state.wallet / UNIT);
    if (method === 'eth_estimateGas') return '0xfde8';
    if (method === 'eth_gasPrice') return state.gasPrice === null ? null : word(state.gasPrice);
    if (method === 'eth_getBlockByNumber') {
      const height = params[0] === 'latest' ? state.block : Number(params[0]);
      const sent = chain.sent.map(({ hash, to, token, units, data, count }) => ({
        hash,
        from: OWNER,
        nonce: word(BigInt(count)),
        to: token ?? to,
        value: word(token === null ? units : 0n),
        input: data,
      }));
      return height > state.block ? null : { ...blockLike(height, 0, height === 1 ? sent : []), timestamp: '0x1' };
    }
    throw new Error(method);
  };
  const pay = vi.fn(async (call: Call, _owner: string, count: number): Promise<Paid> => {
    state.prompts += 1;
    state.onWallet?.();
    if (state.wallet_ === 'turns down')
      return { is: 'no', refused: 'next.wallet_rejected', words: 'Rejected in your wallet. Nothing was sent.' };
    if (state.wallet_ === 'no passkeys') return { is: 'no', refused: 'wallet.no_passkeys', words: CONFIRM_IN_BROWSER };
    if (state.wallet_ === 'had it')
      return { is: 'no', refused: 'wallet.twice', words: 'You sent exactly this before.', at: Date.now() - 3 * 60_000 };
    if (state.wallet_ === 'lost before') return { is: 'lost' };
    // the network takes one payment under each number
    if (chain.count !== count) return { is: 'no', refused: 'wallet.chain', words: 'Rejected by the network. Nothing was sent.' };
    chain.count += 1;
    const hash = word(BigInt(0xabc000 + count));
    if (call.to === state.door && state.circle !== null) {
      const [took, burn] = decodeFunctionData({ abi: OVER_CIRCLE, data: call.data as `0x${string}` }).args;
      const failed = state.reverts || taken.has(took.authNonce) || took.authValidBefore * 1000n <= BigInt(Date.now());
      taken.add(took.authNonce);
      chain.sent.push({ hash, units: burn.amount, count, to: call.to, token: call.to, data: call.data, at: Date.now(), failed });
      if (!failed) state.wallet -= took.amount * UNIT;
      return state.wallet_ === 'lost after' ? { is: 'lost' } : { is: 'sent', hash };
    }
    const token = call.data === '0x' ? null : call.to;
    const [to, units] =
      token === null ? [call.to, BigInt(call.value)] : [`0x${call.data.slice(34, 74)}`, BigInt(`0x${call.data.slice(74, 138)}`)];
    chain.sent.push({ hash, units, count, to, token, data: call.data, at: Date.now(), failed: state.reverts });
    if (!state.reverts && token === null) state.gas -= units;
    if (!state.reverts && token !== null) state.wallet -= units * UNIT;
    return state.wallet_ === 'lost after' ? { is: 'lost' } : { is: 'sent', hash };
  });
  /** Our service hands in what the wallet we made signs, so it knows each of them, and closes what never came. */
  const service = async ({ nonce, ...call }: Called & { nonce: number }): Promise<SendResult> => {
    if (!state.tells) return LOST;
    const it = chain.sent.find((one) => one.count === nonce);
    if (!it) return { ok: false, failure: 'replaced', nothingSent: true } as SendResult;
    const token = call.data === '0x' ? null : call.to;
    return it.token === token && it.data === call.data && (token !== null || it.units === BigInt(call.value))
      ? { ok: true, data: { hash: it.hash } }
      : { ok: false, failure: 'replaced', neverComes: true };
  };
  const asks = asksOver(
    () => (state.node && !state.away ? node : null),
    () => (state.ours ? service : null),
  );
  const became = vi.fn(asks.became);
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
  /** Spending has seen a payment, and lets it be spent. */
  const fill = (txHash: string, amount: Scaled, status: 'pending' | 'available') => {
    const before = bank.came.find((one) => one.txHash === txHash);
    if (before) before.status = status;
    else bank.came.push({ txHash, status, amount });
    if (status === 'available') state.spending = add(state.spending, amount);
  };
  const proofs: { target?: string | undefined; amount?: string | undefined; fields: Record<string, string> }[] = [];
  type Proof = { passkey: true } | { totpCode: string };
  const confirm: Mock<(api: unknown, request: (typeof proofs)[number], by: Proof) => Promise<unknown>> = vi.fn(
    async (_api, request, by) => {
      if (state.proof === 'none') return says('auth.mfa_not_enrolled', 'You do not have access to this.');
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
  const place = (where: 'trading' | 'wallet' | 'spending') => ({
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
  const texts: string[] = [];
  const purses = (): Purse[] => {
    const base = { chainId: 84_532, network: 'Base Sepolia' };
    const has = (one: Scaled) => (state.node ? one : null);
    return [
      { ...base, coin: 'ETH', token: null, decimals: 18, has: has(state.gas) },
      { ...base, coin: 'USDC', token: DOLLAR, decimals: 6, has: has(state.wallet) },
    ];
  };
  let pages = 0;
  const nobodys = () => state.nobodys && ((address: string) => state.nobodys!.includes(address));
  const deps = (): SendingDeps => {
    const kept = bookOf(OWNER, box);
    const hides = (chainId: number) => state.hides.includes(chainId);
    return {
      api: () => api,
      acting: () => ({
        owner: OWNER,
        on: { venueId: 'sim', test: true },
        venue,
        sign: async (request: { kind: string; message?: string }) => {
          if (request.kind === 'message') texts.push(request.message!);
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
      status: () => ({
        venue: { id: 'sim', displayName: 'The Exchange', practice: state.practice },
        chainId: 84_532,
        ...(state.takesIn ? { deposit: route() } : {}),
      }),
      summary: async () => (state.summary ? as(summaryNow()) : lost),
      positions: async () => (state.trades ? as(state.trades) : lost),
      account: () => ({
        status: async () => (state.node ? ok({ enabled: true, available: true, test: true, chainId: 84_532, ...waysIn() }) : lost),
        withdrawalTerms: async () => as(termsNow()),
        withdrawals: async () => (state.list ? as(listNow()) : lost),
        deposits: async () => {
          state.onDeposits?.();
          return state.deposits ? as([...seen]) : lost;
        },
      }),
      allowed: async () => {
        if (state.allowed) return says(state.allowed, `${state.allowed}: this wallet can’t be used here`);
        return state.connected ? ok({ live: true }) : says('protocol.venue_connection_none', 'connect first');
      },
      confirm,
      node: () => (state.node && !state.away ? node : null),
      elsewhere: () => state.away === 'switched',
      pay,
      sign: async (request: SignRequest): Promise<SignResult> => {
        if (request.kind !== 'typedData') throw new Error(request.kind);
        state.prompts += 1;
        state.onPermit?.();
        if (state.wallet_ === 'turns down') return { status: 'rejected' };
        permits.push(request.typedData);
        return { status: 'signed', signature: `0x${'11'.repeat(64)}1b` };
      },
      next: asks.next,
      became,
      landed: asks.landed,
      stays: asks.stays,
      ours: () => state.ours,
      hides,
      purses: async () => purses(),
      known: async () => state.known,
      contract: async () => state.contract,
      verified: async () => state.verified,
      nobodys: async () => nobodys(),
      frozen: async () => state.frozen,
      limit: async (of: unknown) => (of === 'to spending' ? state.stopped : state.holds),
      staysTheirs: async (_chainId: number, address: string) => state.protectedAt === address,
      till: async (rows: Parameters<typeof gone>[1]) =>
        state.bank === 'down' ? { refused: 'x', words: 'Spending is away.' } : tillNow(rows),
      credits: async () => (state.bank === 'down' ? null : bank.came),
      pause: async () => undefined,
      passed: async () => (state.lists ? [...state.others, ...chain.sent.filter((one) => !one.failed)] : null),
      glance: {
        purses,
        others: () => state.namesakes,
        get ownFee() {
          return state.ownFee === 'unasked'
            ? undefined
            : (_owner: string, _chainId: number, to: string) => ((state.ownFeeTo = to), state.ownFee);
        },
        verified: () => state.verified,
        nobodys,
        frozen: () => state.frozen,
        out: () => {
          const waits = gone('trading', kept.list(), listNow() as never, Date.now());
          return (
            outFacts(summaryNow() as never, termsNow() as never, { waits, exchange: 'The Exchange', hides, trades: state.trades }) ?? {
              why: 'unread',
            }
          );
        },
        in: () => ({
          coin: 'USDC',
          exchange: 'The Exchange',
          route: doorIn(waysIn() as never)!,
          network: 'Main Net',
          may: sub(state.wallet, gone(route(), kept.list(), [], Date.now())),
          gas: { coin: 'ETH', has: state.gas },
        }),
        till: () => tillNow(kept.list()),
        places: () => [place('trading'), place('wallet'), place('spending')],
        price: (coin: string) => (coin === 'ETH' ? state.price : null),
      },
      moved: () => undefined,
      works: (id: string | null) => void (busy = id),
      book: () => kept,
      locks,
      page: String((pages += 1)),
    } as never;
  };
  let busy: string | null = null;
  const kept = () => bookOf(OWNER, box).list();
  return {
    state,
    chain,
    permits,
    seen,
    paid,
    prepared,
    elsewhere,
    confirm,
    proofs,
    texts,
    text,
    credit,
    bank,
    fill,
    became,
    kept,
    /** Another tab, or the same one after a reload: nothing is shared but what the browser keeps. */
    tab: () => createSending(deps()),
    /** One with a wallet that they brought, such as MetaMask: whoever goes back takes the press back (`leaveAsked`). */
    broughtTab: () => createSending({ ...deps(), press: pressBrought }),
    paydayTab: (payday: NonNullable<SendingDeps['payday']>) => createSending({ ...deps(), payday }),
    /** One where our service hands in dollars out of the wallet. */
    byUsTab: (by: ByUs, more: Partial<SendingDeps> = {}) => {
      const all = { ...deps(), ...more };
      const takes = (_: string, { token }: { token: string | null }) => token === DOLLAR;
      return createSending({
        ...all,
        byUs: { takes: async (...one) => takes(...one), load: async () => handsIn(by) },
        glance: { ...all.glance, byUs: takes },
      });
    },
    /** The newest move as a screen shows it. */
    row() {
      const one = kept()[0]!;
      const list: { nonce: string }[] = listNow();
      return rowOf(
        one,
        { out: list.find((each) => each.nonce === one.nonce) as never, in: seen.find((each) => each.txHash === one.tx) },
        Date.now(),
        null,
        one.id === busy,
      );
    },
  };
}
export type World = ReturnType<typeof world>;
export type Tab = ReturnType<World['tab']>;

export const out = (amount: string | 'all' = '100'): MoneyDraft => ({ do: 'move', asset: 'USDC', amount, from: 'trading', to: 'wallet' });
export const into = (amount: string | 'all' = '50'): MoneyDraft => ({ do: 'move', asset: 'USDC', amount, from: 'wallet', to: 'trading' });
export const toFriend = (from: 'wallet' | 'trading', amount: string | 'all' = '20', asset = 'USDC', to = FRIEND): MoneyDraft => ({
  do: 'send',
  asset,
  amount,
  from,
  to,
});
export const KNOWS = { lastFour: 'BeAed'.slice(1), accept: ['contract', 'terms', 'again'] };
export async function reviewed(tab: Tab, draft: MoneyDraft = out()): Promise<MoneyReviewed> {
  const made = await tab.review(draft);
  if ('refused' in made) throw new Error(`${made.refused}: ${made.words}`);
  return made;
}
