import {
  encodeAbiParameters,
  encodeDeployData,
  encodeFunctionData,
  getAddress,
  hashTypedData,
  keccak256,
  toHex,
  type Address,
  type Hex,
} from 'viem';
import { WALLET_CARD_ABI } from './artifact.js';
import { placeOf } from './deployer.js';
import { FIRST_WALLET_CARD_BYTECODE } from './first.js';

const salt = keccak256(toHex('intafaced/personal-pay/wallet-card/v1'));
export const CARD_CONFIRM_TOTAL = 50_000_000n;
export const CARD_CONFIRM_COUNT = 5;
/** What makes it, with its rule about small purchases without a second confirmation. */
export const walletCardCreation = (payments: Address, bytecode: Hex): Hex =>
  encodeDeployData({ abi: WALLET_CARD_ABI, bytecode, args: [payments, CARD_CONFIRM_TOTAL, CARD_CONFIRM_COUNT] });
/** Where it has always been. `in-place.ts` keeps the newest one there. */
export const walletCardAddress = (payments: Address): Address => placeOf(salt, walletCardCreation(payments, FIRST_WALLET_CARD_BYTECODE));

export interface CardPlace {
  chainId: number;
  guard: Address;
}
export interface CardTerms {
  owner: Address;
  slot: Hex;
  signer: Address;
  perPayment: bigint;
  perDay: bigint;
  frozen: boolean;
  version: bigint;
  deadline: bigint;
}
export interface CardPayment {
  cardId: Hex;
  version: bigint;
  paymentId: Hex;
  to: Address;
  amount: bigint;
  deadline: bigint;
}

export const walletCardId = (owner: Address, slot: Hex): Hex =>
  keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'bytes32' }], [owner, slot]));
const domain = ({ chainId, guard }: CardPlace) => ({ name: 'WalletCard', version: '1', chainId, verifyingContract: getAddress(guard) });
const EIP712Domain = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
] as const;

export const cardTermsTypedData = (at: CardPlace, t: CardTerms) =>
  ({
    domain: domain(at),
    primaryType: 'CardTerms',
    types: {
      EIP712Domain,
      CardTerms: [
        { name: 'owner', type: 'address' },
        { name: 'slot', type: 'bytes32' },
        { name: 'signer', type: 'address' },
        { name: 'perPayment', type: 'uint128' },
        { name: 'perDay', type: 'uint128' },
        { name: 'frozen', type: 'bool' },
        { name: 'version', type: 'uint64' },
        { name: 'deadline', type: 'uint64' },
      ],
    },
    message: { ...t, perPayment: String(t.perPayment), perDay: String(t.perDay), version: String(t.version), deadline: String(t.deadline) },
  }) as const;
export const configureCardCall = (terms: CardTerms, signature: Hex): Hex =>
  encodeFunctionData({ abi: WALLET_CARD_ABI, functionName: 'configure', args: [terms, signature] });

export const cardPaymentTypedData = (at: CardPlace, p: CardPayment) =>
  ({
    domain: domain(at),
    primaryType: 'CardPayment',
    types: {
      EIP712Domain,
      CardPayment: [
        { name: 'cardId', type: 'bytes32' },
        { name: 'version', type: 'uint64' },
        { name: 'paymentId', type: 'bytes32' },
        { name: 'to', type: 'address' },
        { name: 'amount', type: 'uint256' },
        { name: 'deadline', type: 'uint64' },
      ],
    },
    message: { ...p, amount: String(p.amount), version: String(p.version), deadline: String(p.deadline) },
  }) as const;

export const cardConfirmationTypedData = (at: CardPlace, p: CardPayment) =>
  ({
    domain: domain(at),
    primaryType: 'ConfirmCardPayment',
    types: { EIP712Domain, ConfirmCardPayment: [{ name: 'payment', type: 'bytes32' }] },
    message: {
      payment: hashTypedData({ ...cardPaymentTypedData(at, p), domain: { ...domain(at), chainId: BigInt(at.chainId) }, message: { ...p } }),
    },
  }) as const;

export const walletCardProof = ({ cardId, version, deadline }: CardPayment, signature: Hex, confirmation: Hex = '0x'): Hex =>
  encodeAbiParameters(
    [
      {
        type: 'tuple',
        components: [
          { name: 'cardId', type: 'bytes32' },
          { name: 'version', type: 'uint64' },
          { name: 'deadline', type: 'uint64' },
          { name: 'signature', type: 'bytes' },
          { name: 'confirmation', type: 'bytes' },
        ],
      },
    ],
    [{ cardId, version, deadline, signature, confirmation }],
  );

/** Both ends derive the first card from the wallet. A shopper never chooses somebody else's card number. */
export const WALLET_CARD_SLOT = keccak256(toHex('intafaced/personal-pay/card/everyday'));
