import {
  concat,
  encodeAbiParameters,
  hashTypedData,
  isHex,
  keccak256,
  recoverAddress,
  recoverTypedDataAddress,
  toHex,
  type Hex,
} from 'viem';
import { encodeMsgpack, type MsgpackValue } from './msgpack.js';

/**
 * External: Hyperliquid's two signing schemes, each for one network at a time (`HlSigning`).
 *
 * 1. L1 actions (order, cancelByCloid, updateLeverage): the "phantom agent".
 *    `connectionId = keccak256(msgpack(action) ‖ nonce:u64be ‖ vaultFlag
 *    [‖ vault:20 bytes] [‖ 0x00 ‖ expiresAfter:u64be])`, then the wallet signs
 *    EIP-712 `Agent { source, connectionId }` in the `Exchange` domain
 *    (chain id 1337). `source` is "b" on the test network and "a" on the
 *    real one.
 * 2. User-signed actions (withdraw3, sendToEvmWithData, usdSend, spotSend, sendAsset, usdClassTransfer, approveAgent, approveBuilderFee,
 *    userSetAbstraction): EIP-712
 *    `HyperliquidTransaction:<Name>` in the `HyperliquidSignTransaction`
 *    domain, whose chain id is `signatureChainId`; the message carries
 *    `hyperliquidChain: "Testnet"` or "Mainnet".
 *
 * Mirrors `hyperliquid/utils/signing.py` in the official Python SDK; proven
 * against that SDK's own vectors in `signing.test.ts`.
 */

export const HL_TESTNET_API_URL = 'https://api.hyperliquid-testnet.xyz';
export const HL_TESTNET_CHAIN = 'Testnet';
/** The words that bind a signature to one network. Whoever leaves the network out signs for the test network, which the real one refuses. */
export interface HlTestnetSigning {
  readonly name: 'testnet';
  readonly source: 'b';
  readonly chain: typeof HL_TESTNET_CHAIN;
}
export interface HlMainnetSigning {
  readonly name: 'mainnet';
  readonly source: 'a';
  readonly chain: 'Mainnet';
}
export type HlSigning = HlTestnetSigning | HlMainnetSigning;
export const HL_TESTNET_SIGNING: HlTestnetSigning = { name: 'testnet', source: 'b', chain: HL_TESTNET_CHAIN };
export const HL_MAINNET_SIGNING: HlMainnetSigning = { name: 'mainnet', source: 'a', chain: 'Mainnet' };
export const HL_SIGNATURE_CHAIN_ID = '0x66eee';

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000' as const;

export class HyperliquidNetworkRefusedError extends Error {
  readonly code = 'mainnet_refused' as const;
  constructor(detail: string, network: HlSigning['name'] = 'testnet') {
    super(`refused: ${detail}. This adapter is fixed to the Hyperliquid ${network}.`);
    this.name = 'HyperliquidNetworkRefusedError';
  }
}

export function assertTestnetUrl(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, '');
  if (trimmed !== HL_TESTNET_API_URL) throw new HyperliquidNetworkRefusedError(`base URL ${baseUrl} is not ${HL_TESTNET_API_URL}`);
  return trimmed;
}

function assertChainOf(network: HlSigning, chain: string): void {
  if (chain !== network.chain)
    throw new HyperliquidNetworkRefusedError(`hyperliquidChain "${chain}" is not "${network.chain}"`, network.name);
}

function addressBytes(address: string): Hex {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) throw new Error(`not an address: ${address}`);
  return address.toLowerCase() as Hex;
}

function u64(value: bigint): Hex {
  if (value < 0n || value > 0xffff_ffff_ffff_ffffn) throw new Error(`${value} does not fit u64`);
  return toHex(value, { size: 8 });
}

export function actionHash(action: MsgpackValue, vaultAddress: string | null, nonce: bigint, expiresAfter: bigint | null = null): Hex {
  const parts: Hex[] = [toHex(encodeMsgpack(action)), u64(nonce)];
  if (vaultAddress === null) parts.push('0x00');
  else parts.push('0x01', addressBytes(vaultAddress));
  if (expiresAfter !== null) parts.push('0x00', u64(expiresAfter));
  return keccak256(concat(parts));
}

export const L1_DOMAIN = { name: 'Exchange', version: '1', chainId: 1337, verifyingContract: ZERO_ADDRESS } as const;
export const L1_TYPES = {
  Agent: [
    { name: 'source', type: 'string' },
    { name: 'connectionId', type: 'bytes32' },
  ],
} as const;

export interface L1TypedData {
  readonly domain: typeof L1_DOMAIN;
  readonly types: typeof L1_TYPES;
  readonly primaryType: 'Agent';
  readonly message: { readonly source: string; readonly connectionId: Hex };
}

export function l1TypedData(connectionId: Hex, network: HlSigning = HL_TESTNET_SIGNING): L1TypedData {
  return { domain: L1_DOMAIN, types: L1_TYPES, primaryType: 'Agent', message: { source: network.source, connectionId } };
}

/** Pays what the venue owes the signer for builder and referral fees. Signed like an order. */
export const CLAIM_REWARDS_ACTION = { type: 'claimRewards' } as const;

export const setReferrerAction = (code: string) => ({ type: 'setReferrer', code }) as const;

export const createSubAccountAction = (name: string) => ({ type: 'createSubAccount', name }) as const;

/** `usd` counts millionths of a US dollar. */
export const subAccountTransferAction = (move: { readonly subAccountUser: string; readonly isDeposit: boolean; readonly usd: number }) =>
  ({ type: 'subAccountTransfer', subAccountUser: move.subAccountUser, isDeposit: move.isDeposit, usd: move.usd }) as const;

export type Eip712Field = { readonly name: string; readonly type: string };

export const USER_SIGNED_TYPES = {
  'HyperliquidTransaction:Withdraw': [
    { name: 'hyperliquidChain', type: 'string' },
    { name: 'destination', type: 'string' },
    { name: 'amount', type: 'string' },
    { name: 'time', type: 'uint64' },
  ],
  'HyperliquidTransaction:SendToEvmWithData': [
    { name: 'hyperliquidChain', type: 'string' },
    { name: 'token', type: 'string' },
    { name: 'amount', type: 'string' },
    { name: 'sourceDex', type: 'string' },
    { name: 'destinationRecipient', type: 'string' },
    { name: 'addressEncoding', type: 'string' },
    { name: 'destinationChainId', type: 'uint32' },
    { name: 'gasLimit', type: 'uint64' },
    { name: 'data', type: 'bytes' },
    { name: 'nonce', type: 'uint64' },
  ],
  'HyperliquidTransaction:UsdSend': [
    { name: 'hyperliquidChain', type: 'string' },
    { name: 'destination', type: 'string' },
    { name: 'amount', type: 'string' },
    { name: 'time', type: 'uint64' },
  ],
  'HyperliquidTransaction:SpotSend': [
    { name: 'hyperliquidChain', type: 'string' },
    { name: 'destination', type: 'string' },
    { name: 'token', type: 'string' },
    { name: 'amount', type: 'string' },
    { name: 'time', type: 'uint64' },
  ],
  'HyperliquidTransaction:SendAsset': [
    { name: 'hyperliquidChain', type: 'string' },
    { name: 'destination', type: 'string' },
    { name: 'sourceDex', type: 'string' },
    { name: 'destinationDex', type: 'string' },
    { name: 'token', type: 'string' },
    { name: 'amount', type: 'string' },
    { name: 'fromSubAccount', type: 'string' },
    { name: 'nonce', type: 'uint64' },
  ],
  'HyperliquidTransaction:UsdClassTransfer': [
    { name: 'hyperliquidChain', type: 'string' },
    { name: 'amount', type: 'string' },
    { name: 'toPerp', type: 'bool' },
    { name: 'nonce', type: 'uint64' },
  ],
  'HyperliquidTransaction:ApproveAgent': [
    { name: 'hyperliquidChain', type: 'string' },
    { name: 'agentAddress', type: 'address' },
    { name: 'agentName', type: 'string' },
    { name: 'nonce', type: 'uint64' },
  ],
  'HyperliquidTransaction:ApproveBuilderFee': [
    { name: 'hyperliquidChain', type: 'string' },
    { name: 'maxFeeRate', type: 'string' },
    { name: 'builder', type: 'address' },
    { name: 'nonce', type: 'uint64' },
  ],
  'HyperliquidTransaction:UserSetAbstraction': [
    { name: 'hyperliquidChain', type: 'string' },
    { name: 'user', type: 'address' },
    { name: 'abstraction', type: 'string' },
    { name: 'nonce', type: 'uint64' },
  ],
} as const satisfies Record<string, readonly Eip712Field[]>;

export type UserSignedPrimaryType = keyof typeof USER_SIGNED_TYPES;

export interface UserSignedTypedData {
  readonly domain: {
    readonly name: 'HyperliquidSignTransaction';
    readonly version: '1';
    readonly chainId: number;
    readonly verifyingContract: typeof ZERO_ADDRESS;
  };
  readonly types: { readonly [primaryType: string]: readonly Eip712Field[] };
  readonly primaryType: string;
  readonly message: Readonly<Record<string, string | bigint | boolean>>;
}

export function userSignedTypedData(
  primaryType: string,
  types: readonly Eip712Field[],
  message: Readonly<Record<string, string | bigint | boolean>>,
  signatureChainId: string = HL_SIGNATURE_CHAIN_ID,
  network: HlSigning = HL_TESTNET_SIGNING,
): UserSignedTypedData {
  assertChainOf(network, String(message.hyperliquidChain));
  const typed: Record<string, string | bigint | boolean> = {};
  for (const field of types) {
    const value = message[field.name];
    if (value === undefined) throw new Error(`${primaryType}: missing field ${field.name}`);
    typed[field.name] = value;
  }
  return {
    domain: {
      name: 'HyperliquidSignTransaction',
      version: '1',
      chainId: Number.parseInt(signatureChainId, 16),
      verifyingContract: ZERO_ADDRESS,
    },
    types: { [primaryType]: types },
    primaryType,
    message: typed,
  };
}

export type HlTypedData = L1TypedData | UserSignedTypedData;

/** The last look before something is signed or sent: what was built is for the one network this adapter was started on. */
export function assertSignedFor(network: HlSigning, typed: HlTypedData): void {
  const { message } = typed;
  if (typed.primaryType !== 'Agent') return assertChainOf(network, 'hyperliquidChain' in message ? String(message.hyperliquidChain) : '');
  const source = 'source' in message ? String(message.source) : '';
  if (source !== network.source)
    throw new HyperliquidNetworkRefusedError(`phantom agent source "${source}" is not "${network.source}"`, network.name);
}

export function usdSendAction(
  destination: string,
  amount: string,
  nonce: bigint,
): { readonly action: Record<string, MsgpackValue>; readonly typedData: UserSignedTypedData } {
  const to = addressBytes(destination);
  if (!/^\d+(\.\d+)?$/.test(amount) || /^0+(\.0+)?$/.test(amount)) throw new Error(`usdSend: ${amount} is not a positive decimal`);
  const typedData = userSignedTypedData('HyperliquidTransaction:UsdSend', USER_SIGNED_TYPES['HyperliquidTransaction:UsdSend'], {
    hyperliquidChain: HL_TESTNET_CHAIN,
    destination: to,
    amount,
    time: nonce,
  });
  const action: Record<string, MsgpackValue> = {
    type: 'usdSend',
    signatureChainId: HL_SIGNATURE_CHAIN_ID,
    hyperliquidChain: HL_TESTNET_CHAIN,
    destination: to,
    amount,
    time: Number(nonce),
  };
  return { action, typedData };
}

export function usdClassTransferAction(
  amount: string,
  toPerp: boolean,
  nonce: bigint,
): { readonly action: Record<string, MsgpackValue>; readonly typedData: UserSignedTypedData } {
  if (!/^\d+(\.\d+)?$/.test(amount) || /^0+(\.0+)?$/.test(amount)) throw new Error(`usdClassTransfer: ${amount} is not a positive decimal`);
  const typedData = userSignedTypedData(
    'HyperliquidTransaction:UsdClassTransfer',
    USER_SIGNED_TYPES['HyperliquidTransaction:UsdClassTransfer'],
    { hyperliquidChain: HL_TESTNET_CHAIN, amount, toPerp, nonce },
  );
  const action: Record<string, MsgpackValue> = {
    type: 'usdClassTransfer',
    signatureChainId: HL_SIGNATURE_CHAIN_ID,
    hyperliquidChain: HL_TESTNET_CHAIN,
    amount,
    toPerp,
    nonce: Number(nonce),
  };
  return { action, typedData };
}

function positiveDecimal(label: string, amount: string): void {
  if (!/^\d+(\.\d+)?$/.test(amount) || /^0+(\.0+)?$/.test(amount)) throw new Error(`${label}: ${amount} is not a positive decimal`);
}

export function withdraw3Action(
  destination: string,
  amount: string,
  nonce: bigint,
): { readonly action: Record<string, MsgpackValue>; readonly typedData: UserSignedTypedData } {
  const to = addressBytes(destination);
  positiveDecimal('withdraw3', amount);
  const typedData = userSignedTypedData('HyperliquidTransaction:Withdraw', USER_SIGNED_TYPES['HyperliquidTransaction:Withdraw'], {
    hyperliquidChain: HL_TESTNET_CHAIN,
    destination: to,
    amount,
    time: nonce,
  });
  const action: Record<string, MsgpackValue> = {
    type: 'withdraw3',
    signatureChainId: HL_SIGNATURE_CHAIN_ID,
    hyperliquidChain: HL_TESTNET_CHAIN,
    destination: to,
    amount,
    time: Number(nonce),
  };
  return { action, typedData };
}

export function spotSendAction(
  destination: string,
  token: string,
  amount: string,
  nonce: bigint,
): { readonly action: Record<string, MsgpackValue>; readonly typedData: UserSignedTypedData } {
  const to = addressBytes(destination);
  positiveDecimal('spotSend', amount);
  if (!/^[^:\s]+:0x[0-9a-fA-F]{32}$/.test(token)) throw new Error(`spotSend: ${token} is not <name>:<tokenId>`);
  const typedData = userSignedTypedData('HyperliquidTransaction:SpotSend', USER_SIGNED_TYPES['HyperliquidTransaction:SpotSend'], {
    hyperliquidChain: HL_TESTNET_CHAIN,
    destination: to,
    token,
    amount,
    time: nonce,
  });
  const action: Record<string, MsgpackValue> = {
    type: 'spotSend',
    signatureChainId: HL_SIGNATURE_CHAIN_ID,
    hyperliquidChain: HL_TESTNET_CHAIN,
    destination: to,
    token,
    amount,
    time: Number(nonce),
  };
  return { action, typedData };
}

export interface SendAssetFields {
  readonly destination: string;
  readonly sourceDex: string;
  readonly destinationDex: string;
  readonly token: string;
  readonly amount: string;
  readonly fromSubAccount: string;
}

export function sendAssetAction(
  fields: SendAssetFields,
  nonce: bigint,
): { readonly action: Record<string, MsgpackValue>; readonly typedData: UserSignedTypedData } {
  const to = addressBytes(fields.destination);
  positiveDecimal('sendAsset', fields.amount);
  if (fields.fromSubAccount !== '') addressBytes(fields.fromSubAccount);
  const signed = {
    destination: to,
    sourceDex: fields.sourceDex,
    destinationDex: fields.destinationDex,
    token: fields.token,
    amount: fields.amount,
    fromSubAccount: fields.fromSubAccount === '' ? '' : fields.fromSubAccount.toLowerCase(),
  };
  const typedData = userSignedTypedData('HyperliquidTransaction:SendAsset', USER_SIGNED_TYPES['HyperliquidTransaction:SendAsset'], {
    hyperliquidChain: HL_TESTNET_CHAIN,
    ...signed,
    nonce,
  });
  const action: Record<string, MsgpackValue> = {
    type: 'sendAsset',
    signatureChainId: HL_SIGNATURE_CHAIN_ID,
    hyperliquidChain: HL_TESTNET_CHAIN,
    ...signed,
    nonce: Number(nonce),
  };
  return { action, typedData };
}

export type HlAbstraction = 'disabled' | 'unifiedAccount' | 'portfolioMargin';
export const HL_ABSTRACTIONS: readonly HlAbstraction[] = ['disabled', 'unifiedAccount', 'portfolioMargin'];

export function userSetAbstractionAction({
  user,
  abstraction,
  nonce,
  signatureChainId = HL_SIGNATURE_CHAIN_ID,
}: {
  readonly user: string;
  readonly abstraction: HlAbstraction;
  readonly nonce: bigint;
  readonly signatureChainId?: string;
}): { readonly action: Record<string, MsgpackValue>; readonly typedData: UserSignedTypedData } {
  const who = addressBytes(user);
  if (!HL_ABSTRACTIONS.includes(abstraction)) throw new Error(`userSetAbstraction: ${String(abstraction)} is not a mode the venue sets`);
  const typedData = userSignedTypedData(
    'HyperliquidTransaction:UserSetAbstraction',
    USER_SIGNED_TYPES['HyperliquidTransaction:UserSetAbstraction'],
    { hyperliquidChain: HL_TESTNET_CHAIN, user: who, abstraction, nonce },
    signatureChainId,
  );
  const action: Record<string, MsgpackValue> = {
    type: 'userSetAbstraction',
    signatureChainId,
    hyperliquidChain: HL_TESTNET_CHAIN,
    user: who,
    abstraction,
    nonce: Number(nonce),
  };
  return { action, typedData };
}

const EIP712_DOMAIN_TYPE = 'EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)';

function encodeField(type: string, value: string | bigint | number | boolean): { type: string; value: unknown } {
  switch (type) {
    case 'bool':
      if (typeof value !== 'boolean') throw new Error(`EIP-712 bool field holds ${typeof value}, not a boolean`);
      return { type: 'bool', value };
    case 'string':
      return { type: 'bytes32', value: keccak256(toHex(String(value))) };
    case 'bytes':
      if (!isHex(value)) throw new Error('a bytes field is 0x and hex');
      return { type: 'bytes32', value: keccak256(value) };
    case 'uint32':
    case 'uint64':
    case 'uint256':
      return { type: 'uint256', value: BigInt(value) };
    case 'address':
      return { type: 'address', value: addressBytes(String(value)) };
    case 'bytes32':
      return { type: 'bytes32', value };
    default:
      throw new Error(`EIP-712 field type ${type} is not used by these actions`);
  }
}

/** External: viem refuses a struct name with a colon (`HyperliquidTransaction:Withdraw`), which the venue and every wallet accept. */
export function flatTypedDataDigest(
  domain: { name: string; version: string; chainId: number; verifyingContract: string },
  primaryType: string,
  fields: readonly Eip712Field[],
  message: Readonly<Record<string, string | bigint | number | boolean>>,
): Hex {
  const domainSeparator = keccak256(
    encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }],
      [
        keccak256(toHex(EIP712_DOMAIN_TYPE)),
        keccak256(toHex(domain.name)),
        keccak256(toHex(domain.version)),
        BigInt(domain.chainId),
        addressBytes(domain.verifyingContract),
      ],
    ),
  );
  const typeString = `${primaryType}(${fields.map((f) => `${f.type} ${f.name}`).join(',')})`;
  const encoded = fields.map((f) => {
    const value = message[f.name];
    if (value === undefined) throw new Error(`${primaryType}: missing field ${f.name}`);
    return encodeField(f.type, value);
  });
  const structHash = keccak256(
    encodeAbiParameters(
      [{ type: 'bytes32' }, ...encoded.map((e) => ({ type: e.type }))],
      [keccak256(toHex(typeString)), ...encoded.map((e) => e.value)],
    ),
  );
  return keccak256(concat(['0x1901', domainSeparator, structHash]));
}

export function typedDataDigest(typed: HlTypedData): Hex {
  if (typed.primaryType === 'Agent') return hashTypedData(typed as L1TypedData);
  const user = typed as UserSignedTypedData;
  const fields = user.types[user.primaryType];
  if (!fields) throw new Error(`typed data has no type for ${user.primaryType}`);
  return flatTypedDataDigest(user.domain, user.primaryType, fields, user.message);
}

export async function recoverTypedDataSigner(typed: HlTypedData, signature: string): Promise<string | null> {
  try {
    if (typed.primaryType === 'Agent') {
      return (await recoverTypedDataAddress({ ...(typed as L1TypedData), signature: signature as Hex })).toLowerCase();
    }
    return (await recoverAddress({ hash: typedDataDigest(typed), signature: signature as Hex })).toLowerCase();
  } catch {
    return null;
  }
}

export function splitSignature(signature: string): { r: Hex; s: Hex; v: number } {
  if (!/^0x[0-9a-fA-F]{130}$/.test(signature)) throw new Error('a signature must be 65 bytes of hex');
  const r = `0x${signature.slice(2, 66)}` as Hex;
  const s = `0x${signature.slice(66, 130)}` as Hex;
  let v = Number.parseInt(signature.slice(130, 132), 16);
  if (v < 27) v += 27;
  return { r, s, v };
}
