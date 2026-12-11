import { formatUnits } from 'viem';
import { ADDRESS, APP_CHAIN_ID } from './eip1193';
import { PermitRefused, toBaseUnits as permitBaseUnits } from './permit';

/**
 * Pure rules for the wallet room's Send, Receive and Scan sections. Nothing here reaches a network: the panels ask the
 * person's own wallet for anything that needs one (a contract check, a token check, the send itself).
 */

/** A name a name service would answer for (`alice.eth`, `shop.base.eth`): labels joined by dots, no spaces. */
const NAME = /^(?!0x)[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)+$/i;

export type Destination = { kind: 'empty' } | { kind: 'address'; address: string } | { kind: 'name'; name: string } | { kind: 'invalid' };

/** What the person typed in "To": an address, a name to resolve, or neither. */
export function readDestination(input: string): Destination {
  const text = input.trim();
  if (text === '') return { kind: 'empty' };
  if (ADDRESS.test(text)) return { kind: 'address', address: text };
  if (NAME.test(text)) return { kind: 'name', name: text.toLowerCase() };
  return { kind: 'invalid' };
}

export const sameAddress = (a: string | null | undefined, b: string | null | undefined) =>
  Boolean(a && b && a.toLowerCase() === b.toLowerCase());

/** The last four characters a person types to confirm a new address, compared without case. */
export const lastFour = (address: string) => address.slice(-4).toLowerCase();

/**
 * A decimal amount as whole base units, through the same parser the permit uses (no JavaScript number, trailing zeros
 * allowed, at most a uint256). Null when it is not a positive amount with at most `decimals` places.
 */
export function toBaseUnits(amount: string, decimals: number): bigint | null {
  try {
    return permitBaseUnits(amount, decimals);
  } catch (error) {
    if (error instanceof PermitRefused) return null;
    throw error;
  }
}

/** An answer to `decimals()` (one 32-byte word, at most 255): what a token contract gives and a plain wallet does not. */
export function isTokenDecimals(answer: string | null): boolean {
  if (!answer || !/^0x[0-9a-fA-F]{64}$/.test(answer)) return false;
  return BigInt(answer) <= 255n;
}

/** True when `code` (an eth_getCode answer) shows a contract at the address. */
export const isContractCode = (code: string) => code !== '0x' && code !== '0x0' && code.length > 2;

/** The selector of ERC-20 `decimals()`. */
export const DECIMALS_CALL = '0x313ce567';

export type ScanResult =
  | { kind: 'address'; address: string; chainId: number | null; token?: string }
  | { kind: 'connect'; uri: string }
  | { kind: 'otherNetwork'; chainId: number }
  | { kind: 'unknown' };

/**
 * What a scanned code holds. A payment address (`ethereum:0x…`, EIP-681, with an optional `@chain` and a `transfer`
 * call naming the recipient) or a bare address; a wallet connection request (`wc:…`); anything else is unknown. An
 * address for another network is named as such, never treated as this one.
 */
export function readScan(input: string, appChainId: number = APP_CHAIN_ID): ScanResult {
  const text = input.trim();
  if (ADDRESS.test(text)) return { kind: 'address', address: text, chainId: null };
  if (/^wc:[0-9a-f-]+@\d+\?/i.test(text)) return { kind: 'connect', uri: text };
  const pay = /^ethereum:(?:pay-)?(0x[0-9a-fA-F]{40})(?:@(\d{1,12}))?(?:\/([A-Za-z]\w*))?(?:\?(.*))?$/.exec(text);
  if (!pay) return { kind: 'unknown' };
  const chainId = pay[2] === undefined ? null : Number(pay[2]);
  if (chainId !== null && chainId !== appChainId) return { kind: 'otherNetwork', chainId };
  const fn = pay[3];
  if (fn === undefined) return { kind: 'address', address: pay[1]!, chainId };
  if (fn !== 'transfer') return { kind: 'unknown' };
  const recipient = new URLSearchParams(pay[4] ?? '').get('address');
  // A token request: the recipient, and the token it asks for (never sent as the network's own currency instead).
  return recipient && ADDRESS.test(recipient) ? { kind: 'address', address: recipient, chainId, token: pay[1]! } : { kind: 'unknown' };
}

/** The code the Receive section draws: an EIP-681 address on the app's network, so a scanning wallet picks the right one. */
export const receivePayload = (address: string, chainId: number = APP_CHAIN_ID) => `ethereum:${address}@${chainId}`;

/** The network's own currency, a fact of each chain (Base Sepolia's and 421614's, where the venue's test deposits sit, are test ETH). An unlisted network has none here. */
const NATIVE: Readonly<Record<number, { symbol: string; decimals: number }>> = {
  84532: { symbol: 'ETH', decimals: 18 },
  421614: { symbol: 'ETH', decimals: 18 },
  31337: { symbol: 'ETH', decimals: 18 },
};
export const nativeCurrency = (chainId: number = APP_CHAIN_ID) => (Object.hasOwn(NATIVE, chainId) ? NATIVE[chainId]! : null);

/**
 * A token amount for a person to read: in the token's own decimals, or, when the token did not answer `decimals()`,
 * its base units said as base units by `rawUnits` ("25000000 base units of"). Base units are never shown as the amount.
 */
export function tokenAmount(baseUnits: string, decimals: number | null, rawUnits: (amount: string) => string): string {
  return decimals === null ? rawUnits(baseUnits) : formatUnits(BigInt(baseUnits), decimals);
}

/** Whole base units as an exact decimal string (no rounding, no JavaScript number): 21000000000000 at 18 decimals is "0.000021". */
export function exactUnits(units: bigint, decimals: number): string {
  const negative = units < 0n;
  const digits = (negative ? -units : units).toString().padStart(decimals + 1, '0');
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = decimals > 0 ? digits.slice(digits.length - decimals).replace(/0+$/, '') : '';
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

/**
 * The network fee a mined transaction paid, in the network currency's base units, from its receipt: gas used times the
 * effective gas price, plus the L1 data fee a rollup's receipt names. Null when the receipt does not say (no effective
 * price, or a field that is not a number): the fee is then not known, never 0.
 */
export function receiptFee(receipt: unknown): bigint | null {
  if (!receipt || typeof receipt !== 'object') return null;
  const r = receipt as { gasUsed?: unknown; effectiveGasPrice?: unknown; l1Fee?: unknown };
  const hex = (value: unknown) => (typeof value === 'string' && /^0x[0-9a-fA-F]+$/.test(value) ? BigInt(value) : null);
  const used = hex(r.gasUsed);
  const price = hex(r.effectiveGasPrice);
  if (used === null || price === null) return null;
  if (r.l1Fee === undefined || r.l1Fee === null) return used * price;
  const l1 = hex(r.l1Fee);
  return l1 === null ? null : used * price + l1;
}

/** Hex for a transaction value. */
export const toHexValue = (units: bigint) => `0x${units.toString(16)}`;

/** ERC-20 `transfer(to, amount)` calldata: the token contract moves the person's own tokens to `to`. */
export function transferCalldata(to: string, units: bigint): string {
  const word = (hex: string) => hex.padStart(64, '0');
  return `0xa9059cbb${word(to.slice(2).toLowerCase())}${word(units.toString(16))}`;
}

/**
 * What a token is called in a list. Anyone can create a pool, so a name can be copied: a name two listed tokens share is
 * shown with each one's short address, so the two never look the same.
 */
export function tokenLabel(token: { address: string; name: string }, all: ReadonlyArray<{ address: string; name: string }>): string {
  const shared = all.filter((other) => nameKey(other.name) === nameKey(token.name)).length > 1;
  return shared ? `${token.name} (${shortContract(token.address)})` : token.name;
}

/** A name as compared for lookalikes: compatibility form, no invisible characters or spaces, no case. */
function nameKey(name: string): string {
  return name
    .normalize('NFKC')
    .replace(/[\p{Cf}\p{Zs}\s]/gu, '')
    .toLowerCase();
}

/** A contract address shortened for reading next to a name: 0x0000…a11ce. */
export const shortContract = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;
