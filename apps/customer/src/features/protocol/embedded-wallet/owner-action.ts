/** What our service asks the owner's wallet to sign, held against what this page asked for: anything else is never signed. */
import { isRecord } from '@intafaced/contracts/guards';
import { isSessionKeyName, SESSION_KEY_NAMES } from '@intafaced/contracts/trade-venue-door';

export function scaleDecimal(value: string): bigint | null {
  const m = /^(\d+)(?:\.(\d{1,18}))?$/.exec(value);
  if (!m) return null;
  return BigInt(m[1]!) * 10n ** 18n + BigInt((m[2] ?? '').padEnd(18, '0'));
}

export type ExpectedOwnerAction =
  | { readonly kind: 'approve_agent'; readonly agentAddress: string }
  | { readonly kind: 'revoke_agent'; readonly agentAddress: string; readonly agentName: string }
  | { readonly kind: 'approve_builder_fee'; readonly builder: string; readonly maxFeeBps: string }
  | { readonly kind: 'usd_send'; readonly destination: string; readonly amount: string };

export interface OwnerActionContext {
  readonly owner: string;
  readonly venueId: string;
  readonly test: boolean;
}

export type FieldDef = { readonly name: string; readonly type: string };

const ADDRESS_RE = /^0x[0-9a-f]{40}$/i;
export const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';
const MAX_UINT64 = 0xffffffffffffffffn;

export const HL_DOMAIN_FIELDS: readonly FieldDef[] = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
];
const HL_APPROVE_AGENT_FIELDS: readonly FieldDef[] = [
  { name: 'hyperliquidChain', type: 'string' },
  { name: 'agentAddress', type: 'address' },
  { name: 'agentName', type: 'string' },
  { name: 'nonce', type: 'uint64' },
];
const HL_APPROVE_BUILDER_FEE_FIELDS: readonly FieldDef[] = [
  { name: 'hyperliquidChain', type: 'string' },
  { name: 'maxFeeRate', type: 'string' },
  { name: 'builder', type: 'address' },
  { name: 'nonce', type: 'uint64' },
];
const HL_TRADE_FIELDS: readonly FieldDef[] = [
  { name: 'source', type: 'string' },
  { name: 'connectionId', type: 'bytes32' },
];
/** External: how the exchange names which of its two networks an action is for. */
export const chainSaid = (test: boolean): string => (test ? 'Testnet' : 'Mainnet');
const HL_USD_SEND_FIELDS: readonly FieldDef[] = [
  { name: 'hyperliquidChain', type: 'string' },
  { name: 'destination', type: 'string' },
  { name: 'amount', type: 'string' },
  { name: 'time', type: 'uint64' },
];

export const SIM_DOMAIN_FIELDS: readonly FieldDef[] = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
];
export const SIM_ACTION_FIELDS: readonly FieldDef[] = [
  { name: 'venue', type: 'string' },
  { name: 'owner', type: 'string' },
  { name: 'subAccount', type: 'string' },
  { name: 'signer', type: 'string' },
  { name: 'signerRole', type: 'string' },
  { name: 'kind', type: 'string' },
  { name: 'payload', type: 'string' },
  { name: 'nonce', type: 'string' },
];

export function exactKeys(record: Record<string, unknown>, allowed: readonly string[]): boolean {
  const keys = Object.keys(record);
  return keys.length === allowed.length && allowed.every((k) => Object.hasOwn(record, k));
}

function exactFields(fields: unknown, expected: readonly FieldDef[]): boolean {
  if (!Array.isArray(fields) || fields.length !== expected.length) return false;
  return expected.every((e, i) => {
    const f = fields[i];
    return isRecord(f) && exactKeys(f, ['name', 'type']) && f.name === e.name && f.type === e.type;
  });
}

export function typesMatch(
  types: unknown,
  primaryType: string,
  expectedFields: readonly FieldDef[],
  domainFields: readonly FieldDef[],
): boolean {
  if (!isRecord(types)) return false;
  for (const key of Object.keys(types)) {
    if (key === primaryType) {
      if (!exactFields(types[key], expectedFields)) return false;
    } else if (key === 'EIP712Domain') {
      if (!exactFields(types[key], domainFields)) return false;
    } else {
      return false;
    }
  }
  return Object.hasOwn(types, primaryType);
}

export function sameAddress(actual: unknown, expected: string): boolean {
  return (
    typeof actual === 'string' && ADDRESS_RE.test(actual) && ADDRESS_RE.test(expected) && actual.toLowerCase() === expected.toLowerCase()
  );
}

export function positiveChainId(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function parseUint64(value: unknown): bigint | null {
  if (typeof value === 'bigint') return value >= 0n && value <= MAX_UINT64 ? value : null;
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : null;
  if (typeof value === 'string' && /^(?:0|[1-9]\d*)$/.test(value)) {
    const parsed = BigInt(value);
    return parsed <= MAX_UINT64 ? parsed : null;
  }
  return null;
}

export function sameDecimal(a: string, b: string): boolean {
  const x = scaleDecimal(a);
  const y = scaleDecimal(b.trim());
  return x !== null && y !== null && x === y;
}

function matchesPercentBps(maxFeeRate: string, maxFeeBps: string): boolean {
  if (!/^\d+(?:\.\d{1,18})?%$/.test(maxFeeRate)) return false;
  const percent = scaleDecimal(maxFeeRate.slice(0, -1));
  const bps = scaleDecimal(maxFeeBps.trim());
  return percent !== null && bps !== null && percent * 100n === bps;
}

function matchesHyperliquid(
  domain: Record<string, unknown>,
  types: unknown,
  primaryType: unknown,
  message: Record<string, unknown>,
  expected: ExpectedOwnerAction,
  context: OwnerActionContext,
): boolean {
  if (!exactKeys(domain, ['name', 'version', 'chainId', 'verifyingContract'])) return false;
  if (domain.name !== 'HyperliquidSignTransaction' || domain.version !== '1') return false;
  if (!positiveChainId(domain.chainId) || !sameAddress(domain.verifyingContract, ZERO_ADDRESS)) return false;

  const expectedChain = chainSaid(context.test);
  if (expected.kind === 'approve_agent' || expected.kind === 'revoke_agent') {
    if (primaryType !== 'HyperliquidTransaction:ApproveAgent') return false;
    if (!typesMatch(types, 'HyperliquidTransaction:ApproveAgent', HL_APPROVE_AGENT_FIELDS, HL_DOMAIN_FIELDS)) return false;
    if (!exactKeys(message, ['hyperliquidChain', 'agentAddress', 'agentName', 'nonce'])) return false;
    if (message.hyperliquidChain !== expectedChain) return false;
    const nonce = parseUint64(message.nonce);
    if (nonce === null) return false;
    if (expected.kind === 'approve_agent') {
      return (
        sameAddress(message.agentAddress, expected.agentAddress) &&
        typeof message.agentName === 'string' &&
        isSessionKeyName(message.agentName)
      );
    }
    // Nobody's address under the session's own name: that is how the exchange ends the key that has it.
    return (
      sameAddress(message.agentAddress, ZERO_ADDRESS) &&
      SESSION_KEY_NAMES.includes(expected.agentName) &&
      message.agentName === expected.agentName
    );
  }

  if (expected.kind === 'usd_send') {
    if (primaryType !== 'HyperliquidTransaction:UsdSend') return false;
    if (!typesMatch(types, 'HyperliquidTransaction:UsdSend', HL_USD_SEND_FIELDS, HL_DOMAIN_FIELDS)) return false;
    if (!exactKeys(message, ['hyperliquidChain', 'destination', 'amount', 'time'])) return false;
    if (message.hyperliquidChain !== expectedChain || parseUint64(message.time) === null) return false;
    return (
      sameAddress(message.destination, expected.destination) &&
      typeof message.amount === 'string' &&
      sameDecimal(message.amount, expected.amount)
    );
  }

  if (primaryType !== 'HyperliquidTransaction:ApproveBuilderFee') return false;
  if (!typesMatch(types, 'HyperliquidTransaction:ApproveBuilderFee', HL_APPROVE_BUILDER_FEE_FIELDS, HL_DOMAIN_FIELDS)) return false;
  if (!exactKeys(message, ['hyperliquidChain', 'maxFeeRate', 'builder', 'nonce'])) return false;
  if (message.hyperliquidChain !== expectedChain) return false;
  if (parseUint64(message.nonce) === null) return false;
  return (
    sameAddress(message.builder, expected.builder) &&
    typeof message.maxFeeRate === 'string' &&
    matchesPercentBps(message.maxFeeRate, expected.maxFeeBps)
  );
}

/** External: the actions of the exchange that hand somebody's money on, by the name they are signed under. */
const HANDS_MONEY_ON = ['Withdraw', 'SendToEvmWithData', 'UsdSend', 'SpotSend', 'SendAsset'].map((one) => `HyperliquidTransaction:${one}`);
/**
 * Whether signing it could give their money away: to anybody but themselves at the exchange, or in words that aren't the exchange's at all, such as a
 * permission for a coin. Nobody signs that by itself; whoever asked for a withdrawal holds it against that (`own-withdrawal`).
 */
export function givesMoneyAway(typedData: unknown, owner: string): boolean {
  if (!isRecord(typedData) || !isRecord(typedData.domain) || !isRecord(typedData.message)) return true;
  const { domain, primaryType, message } = typedData;
  if (isPlayMoneyDomain(domain.name)) return message.kind === 'withdraw' || message.kind === 'usd_send';
  if (domain.name === 'Exchange') return false;
  if (domain.name !== 'HyperliquidSignTransaction' || typeof primaryType !== 'string') return true;
  return HANDS_MONEY_ON.includes(primaryType) && !(primaryType.endsWith(':SendAsset') && sameAddress(message.destination, owner));
}

/** Our own stand-ins, whose signatures mean nothing to any real exchange. */
export const isPlayMoneyDomain = (name: unknown): boolean => name === 'INTAFACED TEST venue simulator' || name === 'INTAFACED Practice';

function matchesTestSimulator(
  domain: Record<string, unknown>,
  types: unknown,
  primaryType: unknown,
  message: Record<string, unknown>,
  expected: ExpectedOwnerAction,
  context: OwnerActionContext,
): boolean {
  if (!context.test) return false;
  if (!exactKeys(domain, ['name', 'version', 'chainId'])) return false;
  if (!isPlayMoneyDomain(domain.name) || domain.version !== '1') return false;
  if (!positiveChainId(domain.chainId)) return false;
  if (primaryType !== 'Action') return false;
  if (!typesMatch(types, 'Action', SIM_ACTION_FIELDS, SIM_DOMAIN_FIELDS)) return false;
  if (!exactKeys(message, ['venue', 'owner', 'subAccount', 'signer', 'signerRole', 'kind', 'payload', 'nonce'])) return false;
  if (message.venue !== context.venueId) return false;
  if (!sameAddress(message.owner, context.owner) || message.subAccount !== '') return false;
  if (!sameAddress(message.signer, context.owner) || message.signerRole !== 'owner') return false;
  if (message.kind !== expected.kind) return false;
  if (typeof message.nonce !== 'string' || message.nonce.length === 0) return false;
  if (typeof message.payload !== 'string') return false;

  let payload: unknown;
  try {
    payload = JSON.parse(message.payload);
  } catch {
    return false;
  }
  if (!isRecord(payload) || payload.kind !== expected.kind) return false;

  if (expected.kind === 'approve_agent') {
    return (
      exactKeys(payload, ['kind', 'agentAddress', 'agentName', 'validUntil']) &&
      sameAddress(payload.agentAddress, expected.agentAddress) &&
      typeof payload.agentName === 'string' &&
      SESSION_KEY_NAMES.includes(payload.agentName) &&
      (payload.validUntil === null || (typeof payload.validUntil === 'string' && !Number.isNaN(Date.parse(payload.validUntil))))
    );
  }
  if (expected.kind === 'revoke_agent') {
    return exactKeys(payload, ['kind', 'agentAddress']) && sameAddress(payload.agentAddress, expected.agentAddress);
  }
  if (expected.kind === 'usd_send') {
    return (
      exactKeys(payload, ['kind', 'destination', 'asset', 'amount', 'sendKey']) &&
      sameAddress(payload.destination, expected.destination) &&
      payload.asset === 'USDC' &&
      typeof payload.amount === 'string' &&
      sameDecimal(payload.amount, expected.amount)
    );
  }
  return (
    exactKeys(payload, ['kind', 'builder', 'maxFeeBps']) &&
    sameAddress(payload.builder, expected.builder) &&
    typeof payload.maxFeeBps === 'string' &&
    sameDecimal(payload.maxFeeBps, expected.maxFeeBps)
  );
}

export function matchesOwnerActionTypedData(typedData: unknown, expected: ExpectedOwnerAction, context: OwnerActionContext): boolean {
  if (!isRecord(typedData) || !exactKeys(typedData, ['domain', 'types', 'primaryType', 'message'])) return false;
  if (!isRecord(typedData.domain) || !isRecord(typedData.message)) return false;
  if (typedData.domain.name === 'HyperliquidSignTransaction') {
    return matchesHyperliquid(typedData.domain, typedData.types, typedData.primaryType, typedData.message, expected, context);
  }
  if (isPlayMoneyDomain(typedData.domain.name)) {
    return matchesTestSimulator(typedData.domain, typedData.types, typedData.primaryType, typedData.message, expected, context);
  }
  return false;
}

/**
 * Whether this is a message of the exchange's own trading, for the key it was let in with: an order, a cancel, leverage. Such a key signs nothing
 * else, whoever asks for it. `on` is absent while nobody knows the exchange yet; then it can't be for real money.
 */
export function isForTradingKey(
  typedData: unknown,
  { owner, agent, on }: { readonly owner: string; readonly agent: string; readonly on?: Omit<OwnerActionContext, 'owner'> | undefined },
): boolean {
  if (!isRecord(typedData) || !exactKeys(typedData, ['domain', 'types', 'primaryType', 'message'])) return false;
  const { domain, types, primaryType, message } = typedData;
  if (!isRecord(domain) || !isRecord(message)) return false;
  const test = on?.test ?? true;
  if (isPlayMoneyDomain(domain.name))
    return (
      test &&
      exactKeys(domain, ['name', 'version', 'chainId']) &&
      domain.version === '1' &&
      positiveChainId(domain.chainId) &&
      primaryType === 'Action' &&
      typesMatch(types, 'Action', SIM_ACTION_FIELDS, SIM_DOMAIN_FIELDS) &&
      exactKeys(
        message,
        SIM_ACTION_FIELDS.map(({ name }) => name),
      ) &&
      (on === undefined || message.venue === on.venueId) &&
      sameAddress(message.owner, owner) &&
      sameAddress(message.signer, agent) &&
      message.signerRole === 'agent'
    );
  // External: Hyperliquid names chain 1337 on every network, and the source says which one it is.
  return (
    exactKeys(domain, ['name', 'version', 'chainId', 'verifyingContract']) &&
    domain.name === 'Exchange' &&
    domain.version === '1' &&
    domain.chainId === 1337 &&
    sameAddress(domain.verifyingContract, ZERO_ADDRESS) &&
    primaryType === 'Agent' &&
    typesMatch(types, 'Agent', HL_TRADE_FIELDS, HL_DOMAIN_FIELDS) &&
    exactKeys(message, ['source', 'connectionId']) &&
    message.source === (test ? 'b' : 'a') &&
    typeof message.connectionId === 'string' &&
    /^0x[0-9a-f]{64}$/i.test(message.connectionId)
  );
}
