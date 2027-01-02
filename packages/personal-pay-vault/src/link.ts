import { encodeAbiParameters, encodeDeployData, encodeFunctionData, getAddress, keccak256, toHex, type Address, type Hex } from 'viem';
import { LINK_VAULT_ABI, LINK_VAULT_BYTECODE } from './artifact.js';
import { deployment, placeOf } from './deployer.js';

/** What a wallet signs (EIP-712), in the shape `eth_signTypedData_v4` takes. */
export interface TypedData {
  domain: { name: string; version: string; chainId: number; verifyingContract: Address };
  types: Record<string, Array<{ name: string; type: string }>>;
  primaryType: string;
  message: Record<string, string>;
}
export interface TokenDomain {
  readonly name: string;
  readonly version: string;
  readonly chainId: number;
  readonly verifyingContract: Address;
}
/** Where a vault is. */
export interface VaultPlace {
  readonly chainId: number;
  readonly vault: Address;
}
/** Everything that makes a link this link. Amounts are in the token's smallest units, times in unix seconds. */
export interface LinkTerms {
  readonly sender: Address;
  readonly claimKey: Address;
  readonly amount: bigint;
  readonly expiresAt: bigint;
}

export const DOMAIN_TYPES = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
];
const LINK_TYPEHASH = keccak256(
  toHex('Link(uint256 chainId,address vault,address sender,address claimKey,uint256 amount,uint256 expiresAt)'),
);
const LINK_PARTS = [
  { type: 'bytes32' },
  { type: 'uint256' },
  { type: 'address' },
  { type: 'address' },
  { type: 'address' },
  { type: 'uint256' },
  { type: 'uint256' },
] as const;

/** The same id the contract works out, and the nonce of the deposit. */
export function linkId(at: VaultPlace, t: LinkTerms): Hex {
  return keccak256(
    encodeAbiParameters(LINK_PARTS, [LINK_TYPEHASH, BigInt(at.chainId), at.vault, t.sender, t.claimKey, t.amount, t.expiresAt]),
  );
}

/** What the sender signs to put the money into the vault. The token accepts it only from the vault, and only for this link. */
export const depositTypedData = (
  token: TokenDomain,
  vault: Address,
  { terms: t, validBefore }: { terms: LinkTerms; validBefore: bigint },
): TypedData =>
  receiveTypedData(token, {
    from: t.sender,
    to: vault,
    value: t.amount,
    validBefore,
    nonce: linkId({ chainId: token.chainId, vault }, t),
  });

/** USDC's own message for a payment that only the receiving contract can submit. */
export function receiveTypedData(
  token: TokenDomain,
  m: { from: Address; to: Address; value: bigint; validBefore: bigint; nonce: Hex },
): TypedData {
  return {
    domain: { ...token, verifyingContract: getAddress(token.verifyingContract) },
    types: {
      EIP712Domain: DOMAIN_TYPES,
      ReceiveWithAuthorization: [
        { name: 'from', type: 'address' },
        { name: 'to', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'validAfter', type: 'uint256' },
        { name: 'validBefore', type: 'uint256' },
        { name: 'nonce', type: 'bytes32' },
      ],
    },
    primaryType: 'ReceiveWithAuthorization',
    message: {
      from: getAddress(m.from),
      to: getAddress(m.to),
      value: m.value.toString(),
      validAfter: '0',
      validBefore: m.validBefore.toString(),
      nonce: m.nonce,
    },
  };
}

const vaultDomain = (at: VaultPlace) => ({
  name: 'Personal payment links',
  version: '1',
  chainId: at.chainId,
  verifyingContract: getAddress(at.vault),
});

/** What the link's key signs. The money can then only go to `to`, whoever submits it. */
export function claimTypedData(at: VaultPlace, id: Hex, to: Address): TypedData {
  return {
    domain: vaultDomain(at),
    types: {
      EIP712Domain: DOMAIN_TYPES,
      Claim: [
        { name: 'link', type: 'bytes32' },
        { name: 'to', type: 'address' },
      ],
    },
    primaryType: 'Claim',
    message: { link: id, to: getAddress(to) },
  };
}

/** What the sender signs to have an unclaimed link back. */
export function takeBackTypedData(at: VaultPlace, id: Hex): TypedData {
  return {
    domain: vaultDomain(at),
    types: { EIP712Domain: DOMAIN_TYPES, TakeBack: [{ name: 'link', type: 'bytes32' }] },
    primaryType: 'TakeBack',
    message: { link: id },
  };
}

export const openCall = (t: LinkTerms, validBefore: bigint, signature: Hex): Hex =>
  encodeFunctionData({
    abi: LINK_VAULT_ABI,
    functionName: 'open',
    args: [t.sender, t.claimKey, t.amount, t.expiresAt, validBefore, signature],
  });
export const claimCall = (id: Hex, to: Address, signature: Hex): Hex =>
  encodeFunctionData({ abi: LINK_VAULT_ABI, functionName: 'claim', args: [id, to, signature] });
export const takeBackCall = (id: Hex, signature: Hex): Hex =>
  encodeFunctionData({ abi: LINK_VAULT_ABI, functionName: 'takeBack', args: [id, signature] });
export const giveBackCall = (id: Hex): Hex => encodeFunctionData({ abi: LINK_VAULT_ABI, functionName: 'giveBack', args: [id] });

const SALT = keccak256(toHex('intafaced/personal-pay/link-vault/v1'));
const creation = (token: Address, maxLifetime: bigint): Hex =>
  encodeDeployData({ abi: LINK_VAULT_ABI, bytecode: LINK_VAULT_BYTECODE, args: [token, maxLifetime] });

/** What to send to `DEPLOYER` to make the vault. */
export const vaultDeployment = (token: Address, maxLifetime: bigint): Hex => deployment(SALT, creation(token, maxLifetime));

/** The longest a link may stay open, in seconds. With the token it fixes the one address our contract can have. */
export const LONGEST_LINK = 31n * 86_400n;
/**
 * The one address where our vault for this token and lifetime can be. Anything else is not ours, whatever code it shows: a contract
 * can be made with our code, and with an allowance or a link for a thief already in it. Only the address proves how it was made.
 */
export const vaultAddress = (token: Address, maxLifetime: bigint): Address => placeOf(SALT, creation(token, maxLifetime));
