import { concat, encodeFunctionData, isAddress, keccak256, pad, parseAbi, parseSignature, stringToHex, toHex, type Hex } from 'viem';
import { compare, parseAmount, sub, type Amount } from '@intafaced/ledger-client/money';
import type { UserVenueCircleRoute } from '@intafaced/venue-contracts';
import { HL_TESTNET } from './network.js';

/**
 * External: a deposit of USDC from Arbitrum into the trading account over Circle's CCTP
 * (developers.circle.com/cctp/howtos/transfer-usdc-from-arbitrum-to-hypercore). Hyperliquid calls its own older bridge deprecated.
 *
 * The wallet signs twice: first that Circle's contract may take exactly this amount once (EIP-3009), then the one transaction in which the
 * contract takes it and burns it. Circle's forwarder mints it again beside Hyperliquid and pays it into the account of the same wallet.
 *
 * The permission carries a number made from what the deposit is for. The coin's own contract takes each number once, so the same deposit
 * sent twice goes through once.
 */
export interface CircleDepositAsk {
  readonly route: UserVenueCircleRoute;
  /** Who pays, and whose trading account it goes to. Nobody else's can be named. */
  readonly owner: string;
  readonly units: bigint;
  /** What this deposit is for, the same on every try: a business key, never random. */
  readonly key: string;
  /** Until when the permission can be used. Kept with the deposit, because another one is another permission. */
  readonly validBeforeSec: number;
}

/** How long a permission lasts: long enough for a slow wallet, and then nobody can use it any more. */
export const CIRCLE_PERMISSION_SECONDS = 60 * 60;
/** External: 1000 is Circle's fast transfer, which from Arbitrum costs nothing more. */
const FAST = 1_000;
/** External: the whole balance's place on Hyperliquid: 0 is the perpetual account, which is where its own bridge pays in as well. */
const PERPS = 0;

const EXTENSION = parseAbi([
  'struct Permission { uint256 amount; uint256 authValidAfter; uint256 authValidBefore; bytes32 authNonce; uint8 v; bytes32 r; bytes32 s; }',
  'struct Burn { uint256 amount; uint32 destinationDomain; bytes32 mintRecipient; bytes32 destinationCaller; uint256 maxFee; uint32 minFinalityThreshold; bytes hookData; }',
  'function batchDepositForBurnWithAuth(Permission permission, Burn burn)',
]);

export class CircleDepositRefusedError extends Error {
  constructor(
    readonly reason: 'too_small' | 'bad_address' | 'bad_signature' | 'over',
    detail: string,
  ) {
    super(`deposit refused: ${detail}; nothing was signed or sent`);
    this.name = 'CircleDepositRefusedError';
  }
}

const unitsOf = (amount: string, decimals: number): bigint => parseAmount(amount) / 10n ** BigInt(18 - decimals);

/** What of a deposit lands in the account. Circle keeps its fee out of the amount itself. */
export function arrivesOf(route: UserVenueCircleRoute, amount: Amount): Amount | null {
  const fee = parseAmount(route.circle.fee);
  return compare(amount, fee) > 0 ? sub(amount, fee) : null;
}

function checked({ route, owner, units, validBeforeSec }: CircleDepositAsk, nowSec: number) {
  const { circle } = route;
  for (const address of [owner, route.address, route.token, circle.forwarder])
    if (!isAddress(address, { strict: false })) throw new CircleDepositRefusedError('bad_address', `${address} is not an address`);
  const least = unitsOf(route.minimum ?? '0', route.tokenDecimals);
  const fee = unitsOf(circle.fee, route.tokenDecimals);
  // Less than the fee never arrives, and under the venue's least it would lie there and could not be taken out again.
  if (units < least || units <= fee) throw new CircleDepositRefusedError('too_small', `${units} units is less than can arrive`);
  if (validBeforeSec <= nowSec) throw new CircleDepositRefusedError('over', 'the permission to take the money has run out');
  return { circle, fee };
}

const hexOf = (address: string): Hex => `0x${address.slice(2).toLowerCase()}`;

/** The number of the permission: one for each deposit of each wallet, on every try the same. */
export const permissionNonce = ({ owner, key }: Pick<CircleDepositAsk, 'owner' | 'key'>): Hex =>
  keccak256(toHex(`intafaced circle deposit ${owner.toLowerCase()} ${key}`));

/** What the wallet signs first: Circle's contract may take exactly this amount, once, before that time. */
export function circlePermission(ask: CircleDepositAsk, nowSec: number) {
  const { circle } = checked(ask, nowSec);
  const { route, owner, units, validBeforeSec } = ask;
  return {
    domain: { name: circle.tokenName, version: circle.tokenVersion, chainId: route.chainId, verifyingContract: hexOf(route.token) },
    types: {
      ReceiveWithAuthorization: [
        { name: 'from', type: 'address' },
        { name: 'to', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'validAfter', type: 'uint256' },
        { name: 'validBefore', type: 'uint256' },
        { name: 'nonce', type: 'bytes32' },
      ],
    },
    primaryType: 'ReceiveWithAuthorization' as const,
    message: {
      from: hexOf(owner),
      to: hexOf(route.address),
      value: units.toString(),
      validAfter: '0',
      validBefore: String(validBeforeSec),
      nonce: permissionNonce(ask),
    },
  };
}

/**
 * External: what Circle's forwarder reads to know whose account it pays in: "cctp-forward" in 24 bytes, version 0, a length of 24, the
 * account, and its place there.
 */
export const forwardTo = (account: string): Hex =>
  concat([
    stringToHex('cctp-forward', { size: 24 }),
    toHex(0, { size: 4 }),
    toHex(24, { size: 4 }),
    hexOf(account),
    toHex(PERPS, { size: 4 }),
  ]);

/** The one transaction, with the signed permission in it. Both the receiver and the only one who may finish it are the forwarder: any other value loses the money. */
export function circleDepositCall(ask: CircleDepositAsk, signature: string, nowSec: number): CircleCall {
  return callFor(ask, signature, nowSec, ask.owner);
}

/**
 * The same transaction paid into another account, on Circle's test network alone. External: that network loses what is sent to an account the real
 * one doesn't know, so a rehearsal from a made-up wallet pays into one that exists there.
 */
export function circleRehearsalCall(ask: CircleDepositAsk, signature: string, nowSec: number, account: string): CircleCall {
  if (ask.route.chainId !== HL_TESTNET.circle.deposit.chainId || ask.route.token !== HL_TESTNET.circle.deposit.token)
    throw new CircleDepositRefusedError('bad_address', "a deposit goes into the owner's own account");
  if (!isAddress(account, { strict: false })) throw new CircleDepositRefusedError('bad_address', `${account} is not an address`);
  return callFor(ask, signature, nowSec, account);
}

export interface CircleCall {
  readonly to: string;
  readonly value: string;
  readonly data: Hex;
}

function callFor(ask: CircleDepositAsk, signature: string, nowSec: number, account: string): CircleCall {
  const { circle, fee } = checked(ask, nowSec);
  if (!/^0x[0-9a-fA-F]{130}$/.test(signature)) throw new CircleDepositRefusedError('bad_signature', 'the permission is not signed');
  const { r, s, yParity } = parseSignature(`0x${signature.slice(2)}`);
  const { units: amount, route, validBeforeSec } = ask;
  const forwarder = pad(hexOf(circle.forwarder), { size: 32 });
  const data = encodeFunctionData({
    abi: EXTENSION,
    functionName: 'batchDepositForBurnWithAuth',
    args: [
      { amount, authValidAfter: 0n, authValidBefore: BigInt(validBeforeSec), authNonce: permissionNonce(ask), v: 27 + yParity, r, s },
      {
        amount,
        destinationDomain: circle.domain,
        mintRecipient: forwarder,
        destinationCaller: forwarder,
        maxFee: fee,
        minFinalityThreshold: FAST,
        hookData: forwardTo(account),
      },
    ],
  });
  return { to: route.address, value: '0', data };
}
