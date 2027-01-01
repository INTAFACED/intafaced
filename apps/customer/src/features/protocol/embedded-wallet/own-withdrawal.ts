/** What the wallet signs for a withdrawal, held against what was reviewed. In a part of its own: only a withdrawal needs it. */
import { isRecord } from '@intafaced/contracts/guards';
import { CIRCLE_DOMAIN_OF } from '@intafaced/venue-hyperliquid/circle-domains';
import {
  exactKeys,
  HL_DOMAIN_FIELDS,
  isPlayMoneyDomain,
  parseUint64,
  positiveChainId,
  sameAddress,
  sameDecimal,
  SIM_ACTION_FIELDS,
  SIM_DOMAIN_FIELDS,
  typesMatch,
  ZERO_ADDRESS,
  type FieldDef,
  type OwnerActionContext,
} from './owner-action';

export interface OwnWithdrawal {
  readonly asset: string;
  readonly amount: string;
  readonly destination: string;
  /** The network it goes to straight from the exchange. Left out: the exchange's own bridge. */
  readonly route?: { readonly chainId: number };
}

const text = (...names: readonly string[]): readonly FieldDef[] => names.map((name) => ({ name, type: 'string' }));
/** External: how Hyperliquid has a withdrawal over its own bridge signed, and one over Circle's (`USER_SIGNED_TYPES` of its adapter; a test compares them). */
const BRIDGE = [...text('hyperliquidChain', 'destination', 'amount'), { name: 'time', type: 'uint64' }];
const CIRCLE = [
  ...text('hyperliquidChain', 'token', 'amount', 'sourceDex', 'destinationRecipient', 'addressEncoding'),
  { name: 'destinationChainId', type: 'uint32' },
  { name: 'gasLimit', type: 'uint64' },
  { name: 'data', type: 'bytes' },
  { name: 'nonce', type: 'uint64' },
];
/** It asks for 200,000. A little more may be needed one day, and never so much that the gas is worth something. */
const MOST_GAS = 1_000_000n;
const namesOf = (fields: readonly FieldDef[]) => fields.map(({ name }) => name);
const isAmount = (said: unknown, asked: string): boolean => typeof said === 'string' && sameDecimal(said, asked);

function atHyperliquid({ domain, types, primaryType, message }: Record<string, unknown>, asked: OwnWithdrawal, test: boolean): boolean {
  if (!isRecord(domain) || !isRecord(message)) return false;
  if (!exactKeys(domain, namesOf(HL_DOMAIN_FIELDS)) || domain.version !== '1') return false;
  if (!positiveChainId(domain.chainId) || !sameAddress(domain.verifyingContract, ZERO_ADDRESS)) return false;
  if (message.hyperliquidChain !== (test ? 'Testnet' : 'Mainnet') || !isAmount(message.amount, asked.amount)) return false;
  const isIn = (name: string, fields: readonly FieldDef[]): boolean =>
    primaryType === `HyperliquidTransaction:${name}` &&
    typesMatch(types, primaryType, fields, HL_DOMAIN_FIELDS) &&
    exactKeys(message, namesOf(fields));
  if (!asked.route)
    return isIn('Withdraw', BRIDGE) && sameAddress(message.destination, asked.destination) && parseUint64(message.time) !== null;
  const gas = parseUint64(message.gasLimit),
    to = CIRCLE_DOMAIN_OF[asked.route.chainId];
  return (
    isIn('SendToEvmWithData', CIRCLE) &&
    sameAddress(message.destinationRecipient, asked.destination) &&
    to !== undefined &&
    parseUint64(message.destinationChainId) === BigInt(to) &&
    message.token === 'USDC' &&
    message.sourceDex === (asked.asset === 'USDC' ? 'spot' : '') &&
    message.addressEncoding === 'hex' &&
    message.data === '0x' &&
    gas !== null &&
    gas <= MOST_GAS &&
    parseUint64(message.nonce) !== null
  );
}

/** Our own stand-ins sign the whole order as it was given. */
function atOurOwn(
  { domain, types, primaryType, message }: Record<string, unknown>,
  asked: OwnWithdrawal,
  { owner, venueId }: OwnerActionContext,
): boolean {
  if (!isRecord(domain) || !isRecord(message)) return false;
  if (!exactKeys(domain, namesOf(SIM_DOMAIN_FIELDS)) || domain.version !== '1' || !positiveChainId(domain.chainId)) return false;
  if (primaryType !== 'Action' || !typesMatch(types, 'Action', SIM_ACTION_FIELDS, SIM_DOMAIN_FIELDS)) return false;
  if (!exactKeys(message, namesOf(SIM_ACTION_FIELDS)) || message.venue !== venueId || message.kind !== 'withdraw') return false;
  if (
    !sameAddress(message.owner, owner) ||
    !sameAddress(message.signer, owner) ||
    message.signerRole !== 'owner' ||
    message.subAccount !== ''
  )
    return false;
  let order: unknown;
  try {
    order = JSON.parse(String(message.payload));
  } catch {
    return false;
  }
  return (
    isRecord(order) &&
    order.kind === 'withdraw' &&
    order.asset === asked.asset &&
    isAmount(order.amount, asked.amount) &&
    sameAddress(order.destination, asked.destination) &&
    (isRecord(order.route) ? order.route.chainId : undefined) === asked.route?.chainId
  );
}

/** Exactly the withdrawal they reviewed: this amount, to this address, on this network. Anything else is never signed. */
export function isOwnWithdrawal(typedData: unknown, asked: OwnWithdrawal, context: OwnerActionContext): boolean {
  if (!isRecord(typedData) || !exactKeys(typedData, ['domain', 'types', 'primaryType', 'message']) || !isRecord(typedData.domain))
    return false;
  const { name } = typedData.domain;
  if (name === 'HyperliquidSignTransaction') return atHyperliquid(typedData, asked, context.test);
  return context.test && isPlayMoneyDomain(name) && atOurOwn(typedData, asked, context);
}
