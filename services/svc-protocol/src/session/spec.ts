import { encodeAbiParameters, isAddress, keccak256, toFunctionSelector, getAddress as toChecksum } from 'viem';
import type { Address, Hex } from 'viem';
import { protocolSessionSpecInputSchema, type ProtocolSessionSpecInput } from '@intafaced/contracts/protocol-procedures';
import { swapMinOutFloor } from '../amm/slippage.js';

const ZERO_ADDRESS: Address = '0x0000000000000000000000000000000000000000';

export const MAX_SESSION_DURATION_SECONDS = 30 * 24 * 60 * 60;
const MAX_TARGETS = 32;
const MAX_SELECTORS = 32;

export const FORBIDDEN_SIGNATURES = [
  'transfer(address,uint256)',
  'transferFrom(address,address,uint256)',
  'approve(address,uint256)',
  'increaseAllowance(address,uint256)',
  'permit(address,address,uint256,uint256,uint8,bytes32,bytes32)',
  'setApprovalForAll(address,bool)',
  'safeTransferFrom(address,address,uint256)',
  'safeTransferFrom(address,address,uint256,bytes)',
  'safeTransferFrom(address,address,uint256,uint256,bytes)',
  'safeBatchTransferFrom(address,address,uint256[],uint256[],bytes)',
  'approve(address,address,uint160,uint48)',
  'transferOwnership(address)',
  'upgradeTo(address)',
  'upgradeToAndCall(address,bytes)',
  'open(address,address,uint128,address,uint32,bytes32)',
  'open(address,address,uint128,address,address,uint16,uint32,uint8)',
  'lock(uint256)',
  'release(uint256)',
  'dispute(uint256)',
  'returnToSeller(uint256)',
  'buy(uint256)',
  'bid(uint256,uint256)',
  'list(address,uint256,address,uint256)',
  'startAuction(address,uint256,address,uint256,uint32)',
  'approveSpend(uint256)',
  'setHeirs(address[],uint16[])',
  'addGuardian(address)',
  'removeGuardian(address)',
  'proposeRecovery(address)',
  'approveRecoveryWithSignature(address,address,bytes)',
  'setThreshold(uint64)',
  'setSettlement(address)',
  'withdrawFloat(address,uint256)',
  'create(address,uint256,address,uint64)',
  'launch((address,string,string,uint8,uint256,address,uint16,uint256,uint256,uint64,bytes32))',
  'createToken(bytes32,(string,string,uint8,uint256,address))',
  'exactIn((address[],address[],uint256,uint256,uint256[],address,uint256,uint8,bool))',
  'exactOut((address[],address[],uint256,uint256,uint256[],address,uint256,uint8,bool))',
  'selfPermit(address,uint256,uint256,uint8,bytes32,bytes32,bool)',
  'standingPermit(address,uint160,uint48,uint48,uint256,bytes)',
  'multicall(bytes[])',
  'createAndSeed(address,address,uint16,uint256,uint256,uint256,address,uint256)',
  'permit(address,address,address,uint160,uint48,uint48,uint256,bytes)',
  'permitTransferFrom(address,uint256,uint256,uint256,address,address,uint256,bytes)',
  'transferFrom(address,address,uint160,address)',
  'increaseApproval(address,uint256)',
  'permit(address,address,uint256,uint256,bool,uint8,bytes32,bytes32)',
  'burn(uint256)',
  'transferAndCall(address,uint256)',
  'approveAndCall(address,uint256)',
] as const;

export const FORBIDDEN_SELECTORS: ReadonlyMap<Hex, string> = new Map(
  FORBIDDEN_SIGNATURES.map((sig) => [toFunctionSelector(sig).toLowerCase() as Hex, sig]),
);

export function isOutboundTransferSelector(selector: Hex): boolean {
  return FORBIDDEN_SELECTORS.has(selector.toLowerCase() as Hex);
}

export const RECIPIENT_SCOPED_CALLS = [
  { signature: 'swapExactIn(address,uint256,uint256,address)', recipientArg: 3 },
  { signature: 'swapExactIn(address,address,uint256,uint256,address)', recipientArg: 4 },
  { signature: 'swap(uint256,uint256,address)', recipientArg: 2 },
  { signature: 'mint(address,uint256,uint256)', recipientArg: 0 },
  { signature: 'burn(address,uint256)', recipientArg: 0 },
  { signature: 'proposeSpend(address,uint256)', recipientArg: 0 },
  { signature: 'setTokenRoyalty(uint256,address,uint16)', recipientArg: 1 },
  { signature: 'addLiquidity(address,uint256,uint256,uint256,uint256,uint256,address,uint256)', recipientArg: 6 },
  { signature: 'removeLiquidity(address,uint256,uint256,uint256,address,uint256)', recipientArg: 4 },
  { signature: 'swapAndAdd(address,address,uint256,uint256,address,uint256)', recipientArg: 4 },
  { signature: 'skim(address)', recipientArg: 0 },
  { signature: 'deposit(uint256,address)', recipientArg: 1 },
  { signature: 'mint(uint256,address)', recipientArg: 1 },
  { signature: 'swapExactTokensForTokens(uint256,uint256,address[],address,uint256)', recipientArg: 3 },
] as const;

export const TARGET_ARG_CALLS = [
  { signature: 'swapExactIn(address,address,uint256,uint256,address)', targetArg: 0 },
  { signature: 'addLiquidity(address,uint256,uint256,uint256,uint256,uint256,address,uint256)', targetArg: 0 },
  { signature: 'removeLiquidity(address,uint256,uint256,uint256,address,uint256)', targetArg: 0 },
  { signature: 'swapAndAdd(address,address,uint256,uint256,address,uint256)', targetArg: 0 },
] as const;

const TARGET_ARG_OFFSETS: ReadonlyMap<Hex, number> = new Map(
  TARGET_ARG_CALLS.map((c) => [toFunctionSelector(c.signature).toLowerCase() as Hex, 4 + 32 * c.targetArg]),
);

export const RECIPIENT_OFFSETS: ReadonlyMap<Hex, number> = new Map(
  RECIPIENT_SCOPED_CALLS.map((c) => [toFunctionSelector(c.signature).toLowerCase() as Hex, 4 + 32 * c.recipientArg]),
);

const POOL_SWAP_EXACT_IN = toFunctionSelector('swapExactIn(address,uint256,uint256,address)').toLowerCase();
const ROUTER_SWAP_EXACT_IN = toFunctionSelector('swapExactIn(address,address,uint256,uint256,address)').toLowerCase();

export type SwapExactInCall =
  | { readonly kind: 'pool'; readonly tokenIn: Address; readonly amountIn: bigint; readonly minAmountOut: bigint }
  | {
      readonly kind: 'router';
      readonly pool: Address;
      readonly tokenIn: Address;
      readonly amountIn: bigint;
      readonly minAmountOut: bigint;
    };

function hexWord(data: Hex, argIndex: number): string | null {
  const start = 2 + (4 + 32 * argIndex) * 2;
  const end = start + 64;
  if (data.length < end) return null;
  return data.slice(start, end).toLowerCase();
}

function uintAt(data: Hex, argIndex: number): bigint | null {
  const word = hexWord(data, argIndex);
  return word == null ? null : BigInt(`0x${word}`);
}

function addressAt(data: Hex, argIndex: number): Address | null {
  const word = hexWord(data, argIndex);
  if (word == null || !word.startsWith('0'.repeat(24))) return null;
  try {
    return toChecksum(`0x${word.slice(24)}`);
  } catch {
    return null;
  }
}

export function readSwapExactInCall(data: Hex): SwapExactInCall | 'truncated' | null {
  if (data.length < 10) return null;
  const selector = data.slice(0, 10).toLowerCase();
  if (selector === POOL_SWAP_EXACT_IN) {
    const tokenIn = addressAt(data, 0);
    const amountIn = uintAt(data, 1);
    const minAmountOut = uintAt(data, 2);
    if (tokenIn == null || amountIn == null || minAmountOut == null) return 'truncated';
    return { kind: 'pool', tokenIn, amountIn, minAmountOut };
  }
  if (selector === ROUTER_SWAP_EXACT_IN) {
    const pool = addressAt(data, 0);
    const tokenIn = addressAt(data, 1);
    const amountIn = uintAt(data, 2);
    const minAmountOut = uintAt(data, 3);
    if (pool == null || tokenIn == null || amountIn == null || minAmountOut == null) return 'truncated';
    return { kind: 'router', pool, tokenIn, amountIn, minAmountOut };
  }
  return null;
}

export interface SessionSpec {
  readonly key: Address;
  readonly validAfter: number;
  readonly validUntil: number;
  readonly spendLimitWei: bigint;
  readonly targets: readonly Address[];
  readonly selectors: readonly Hex[];
}

export interface SessionSpecInput {
  readonly key: Address;
  readonly validAfter: number;
  readonly validUntil: number;
  readonly spendLimitWei: string;
  readonly targets: readonly Address[];
  readonly selectors: readonly Hex[];
}

export function sessionSpecFromWire(wire: ProtocolSessionSpecInput): SessionSpecInput {
  return {
    key: toChecksum(wire.key),
    validAfter: wire.validAfter,
    validUntil: wire.validUntil,
    spendLimitWei: wire.spendLimitWei,
    targets: wire.targets.map((t) => toChecksum(t)),
    selectors: wire.selectors.map((v) => v.toLowerCase() as Hex),
  };
}

export const sessionSpecInputSchema = protocolSessionSpecInputSchema.transform(sessionSpecFromWire);

const SESSION_SPEC_ABI = [
  { name: 'key', type: 'address' },
  { name: 'validAfter', type: 'uint48' },
  { name: 'validUntil', type: 'uint48' },
  { name: 'spendLimitWei', type: 'uint128' },
  { name: 'targets', type: 'address[]' },
  { name: 'selectors', type: 'bytes4[]' },
] as const;

function encodeSessionSpec(spec: SessionSpec): Hex {
  return encodeAbiParameters(SESSION_SPEC_ABI, [
    spec.key,
    spec.validAfter,
    spec.validUntil,
    spec.spendLimitWei,
    [...spec.targets],
    [...spec.selectors],
  ]);
}

export function hashSessionSpec(spec: SessionSpec): Hex {
  return keccak256(encodeSessionSpec(spec));
}

export type SessionScopeCode =
  | 'session.key_required'
  | 'session.expiry_required'
  | 'session.expiry_in_past'
  | 'session.duration_exceeded'
  | 'session.targets_required'
  | 'session.targets_too_many'
  | 'session.zero_target_forbidden'
  | 'session.self_target_forbidden'
  | 'session.duplicate_target'
  | 'session.selectors_required'
  | 'session.selectors_too_many'
  | 'session.fallback_selector_forbidden'
  | 'session.duplicate_selector'
  | 'session.outbound_transfer_forbidden'
  | 'session.spend_limit_overflow';

export class SessionScopeError extends Error {
  constructor(
    readonly code: SessionScopeCode,
    message: string,
  ) {
    super(message);
    this.name = 'SessionScopeError';
  }
}

const UINT128_MAX = (1n << 128n) - 1n;

export interface GrantContext {
  account: Address;
  now: number;
}

function assertGrantableSession(spec: SessionSpec, ctx: GrantContext): void {
  if (!isAddress(spec.key, { strict: false }) || spec.key === ZERO_ADDRESS) {
    throw new SessionScopeError('session.key_required', 'A session needs a key');
  }

  if (spec.validUntil === 0) {
    throw new SessionScopeError('session.expiry_required', 'A session key must expire. There is no permanent delegation on this plane.');
  }
  if (spec.validUntil <= ctx.now) {
    throw new SessionScopeError('session.expiry_in_past', `validUntil ${spec.validUntil} is not in the future`);
  }
  if (spec.validUntil <= spec.validAfter) {
    throw new SessionScopeError('session.expiry_in_past', `validUntil ${spec.validUntil} is not after validAfter ${spec.validAfter}`);
  }
  if (spec.validUntil - ctx.now > MAX_SESSION_DURATION_SECONDS) {
    throw new SessionScopeError(
      'session.duration_exceeded',
      `A session may not expire more than ${MAX_SESSION_DURATION_SECONDS}s (30 days) from now`,
    );
  }

  if (spec.targets.length === 0) {
    throw new SessionScopeError('session.targets_required', 'A session needs an explicit target allowlist');
  }
  if (spec.targets.length > MAX_TARGETS) {
    throw new SessionScopeError('session.targets_too_many', `At most ${MAX_TARGETS} targets`);
  }

  const seenTargets = new Set<string>();
  for (const target of spec.targets) {
    const lower = target.toLowerCase();
    if (lower === ZERO_ADDRESS.toLowerCase()) {
      throw new SessionScopeError('session.zero_target_forbidden', 'The zero address is not a target');
    }
    if (lower === ctx.account.toLowerCase()) {
      throw new SessionScopeError('session.self_target_forbidden', 'A session key may never call the account itself');
    }
    if (seenTargets.has(lower)) {
      throw new SessionScopeError('session.duplicate_target', `Duplicate target ${target}`);
    }
    seenTargets.add(lower);
  }

  if (spec.selectors.length === 0) {
    throw new SessionScopeError('session.selectors_required', 'A session needs an explicit selector allowlist');
  }
  if (spec.selectors.length > MAX_SELECTORS) {
    throw new SessionScopeError('session.selectors_too_many', `At most ${MAX_SELECTORS} selectors`);
  }

  const seenSelectors = new Set<string>();
  for (const selector of spec.selectors) {
    const lower = selector.toLowerCase() as Hex;
    if (lower === '0x00000000') {
      throw new SessionScopeError(
        'session.fallback_selector_forbidden',
        'A zero selector is a raw fallback call — an unbounded hole in an exact allowlist',
      );
    }
    const signature = FORBIDDEN_SELECTORS.get(lower);
    if (signature) {
      throw new SessionScopeError(
        'session.outbound_transfer_forbidden',
        `A session key may never be granted "${signature}" (${lower}). ` + 'Withdrawal power belongs to the owner key and nowhere else.',
      );
    }
    if (seenSelectors.has(lower)) {
      throw new SessionScopeError('session.duplicate_selector', `Duplicate selector ${lower}`);
    }
    seenSelectors.add(lower);
  }

  if (spec.spendLimitWei < 0n || spec.spendLimitWei > UINT128_MAX) {
    throw new SessionScopeError('session.spend_limit_overflow', 'spendLimitWei does not fit in uint128');
  }
}

export function createSessionSpec(input: SessionSpecInput, ctx: GrantContext): SessionSpec {
  const spec: SessionSpec = Object.freeze({
    key: input.key,
    validAfter: input.validAfter,
    validUntil: input.validUntil,
    spendLimitWei: BigInt(input.spendLimitWei),
    targets: Object.freeze([...input.targets]),
    selectors: Object.freeze([...input.selectors]),
  });
  assertGrantableSession(spec, ctx);
  return spec;
}

export type SessionCallCode =
  | 'allowed'
  | 'session.not_yet_valid'
  | 'session.expired'
  | 'session.self_call_forbidden'
  | 'session.target_not_allowed'
  | 'session.calldata_too_short'
  | 'session.selector_not_allowed'
  | 'session.outbound_transfer_forbidden'
  | 'session.recipient_not_account'
  | 'session.recipient_calldata_too_short'
  | 'session.target_arg_not_allowed'
  | 'session.target_arg_calldata_too_short'
  | 'session.slippage_unbounded'
  | 'session.swap_min_out_below_bound'
  | 'session.spend_limit_exceeded';

export interface SessionCallDecision {
  readonly allowed: boolean;
  readonly code: SessionCallCode;
  readonly reason: string;
  readonly spentAfterWei: bigint;
}

export interface SessionCallQuery {
  spec: SessionSpec;
  account: Address;
  target: Address;
  value: bigint;
  data: Hex;
  spentWei: bigint;
  now: number;
  swapBound?: { readonly quoteOut: bigint; readonly slippageBps: number };
}

export function evaluateSessionCall(q: SessionCallQuery): SessionCallDecision {
  const deny = (code: SessionCallCode, reason: string): SessionCallDecision => ({
    allowed: false,
    code,
    reason,
    spentAfterWei: q.spentWei,
  });

  if (q.now < q.spec.validAfter) return deny('session.not_yet_valid', `Session is not valid until ${q.spec.validAfter}`);
  if (q.now >= q.spec.validUntil) return deny('session.expired', `Session expired at ${q.spec.validUntil}`);

  if (q.target.toLowerCase() === q.account.toLowerCase()) {
    return deny('session.self_call_forbidden', 'A session key may never call the account itself');
  }
  if (!q.spec.targets.some((t) => t.toLowerCase() === q.target.toLowerCase())) {
    return deny('session.target_not_allowed', `${q.target} is not in this session's target allowlist`);
  }

  if (q.data.length < 10) {
    return deny('session.calldata_too_short', 'A session call must carry a 4-byte selector');
  }
  const selector = q.data.slice(0, 10).toLowerCase() as Hex;

  if (!q.spec.selectors.some((s) => s.toLowerCase() === selector)) {
    return deny('session.selector_not_allowed', `${selector} is not in this session's selector allowlist`);
  }
  const forbidden = FORBIDDEN_SELECTORS.get(selector);
  if (forbidden) {
    return deny('session.outbound_transfer_forbidden', `"${forbidden}" is never callable by a session key`);
  }

  const recipientOffset = RECIPIENT_OFFSETS.get(selector);
  if (recipientOffset !== undefined) {
    const start = 2 + recipientOffset * 2;
    const end = start + 64;
    if (q.data.length < end) {
      return deny(
        'session.recipient_calldata_too_short',
        `${selector} names a recipient, but the calldata ends before it. A session call must carry its recipient.`,
      );
    }
    const word = q.data.slice(start, end).toLowerCase();
    const expected = '0'.repeat(24) + q.account.slice(2).toLowerCase();
    if (word !== expected) {
      return deny(
        'session.recipient_not_account',
        `${selector} sends its output to 0x${word}, not to the account ${q.account}. A session key trades for its account only.`,
      );
    }
  }

  const targetArgOffset = TARGET_ARG_OFFSETS.get(selector);
  if (targetArgOffset !== undefined) {
    const start = 2 + targetArgOffset * 2;
    const end = start + 64;
    if (q.data.length < end) {
      return deny(
        'session.target_arg_calldata_too_short',
        `${selector} names a contract it trusts, but the calldata ends before it. A session call must carry it.`,
      );
    }
    const word = q.data.slice(start, end).toLowerCase();
    const clean = word.startsWith('0'.repeat(24));
    if (!clean || !q.spec.targets.some((t) => t.slice(2).toLowerCase() === word.slice(24))) {
      return deny(
        'session.target_arg_not_allowed',
        `${selector} trusts the contract at 0x${word}, which is not one of this session's targets. A session may only route through contracts its owner allowed.`,
      );
    }
  }

  const swap = readSwapExactInCall(q.data);
  if (swap === 'truncated') {
    return deny(
      'session.slippage_unbounded',
      `${selector} is a swap whose slippage cannot be read. A session swap needs a bounded minAmountOut.`,
    );
  }
  if (swap) {
    const floor = q.swapBound == null ? null : swapMinOutFloor(q.swapBound.quoteOut, q.swapBound.slippageBps);
    if (floor == null || q.swapBound == null) {
      return deny(
        'session.slippage_unbounded',
        `swapExactIn minAmountOut ${swap.minAmountOut.toString()} is not bounded by a fresh quote and a configured slippage.`,
      );
    }
    if (swap.minAmountOut < floor) {
      return deny(
        'session.swap_min_out_below_bound',
        `minAmountOut ${swap.minAmountOut.toString()} is below the slippage floor ${floor.toString()} ` +
          `(quote ${q.swapBound.quoteOut.toString()} at ${q.swapBound.slippageBps} bps).`,
      );
    }
  }

  const spentAfterWei = q.spentWei + q.value;
  if (spentAfterWei > q.spec.spendLimitWei) {
    return deny('session.spend_limit_exceeded', `${spentAfterWei} wei exceeds the session cap of ${q.spec.spendLimitWei} wei`);
  }

  return { allowed: true, code: 'allowed', reason: 'Within session scope', spentAfterWei };
}
