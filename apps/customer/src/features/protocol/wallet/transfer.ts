import { formatUnits } from 'viem';
import { ADDRESS, APP_CHAIN_ID } from './eip1193';
import { PermitRefused, toBaseUnits as permitBaseUnits } from './permit';

const NAME = /^(?!0x)[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)+$/i;

export type Destination = { kind: 'empty' } | { kind: 'address'; address: string } | { kind: 'name'; name: string } | { kind: 'invalid' };

export function readDestination(input: string): Destination {
  const text = input.trim();
  if (text === '') return { kind: 'empty' };
  if (ADDRESS.test(text)) return { kind: 'address', address: text };
  if (NAME.test(text)) return { kind: 'name', name: text.toLowerCase() };
  return { kind: 'invalid' };
}

export const sameAddress = (a: string | null | undefined, b: string | null | undefined) =>
  Boolean(a && b && a.toLowerCase() === b.toLowerCase());

export const lastFour = (address: string) => address.slice(-4).toLowerCase();

export function toBaseUnits(amount: string, decimals: number): bigint | null {
  try {
    return permitBaseUnits(amount, decimals);
  } catch (error) {
    if (error instanceof PermitRefused) return null;
    throw error;
  }
}

export function isTokenDecimals(answer: string | null): boolean {
  if (!answer || !/^0x[0-9a-fA-F]{64}$/.test(answer)) return false;
  return BigInt(answer) <= 255n;
}

export const isContractCode = (code: string) => code !== '0x' && code !== '0x0' && code.length > 2;

export const DECIMALS_CALL = '0x313ce567';

export type ScanResult =
  | { kind: 'address'; address: string; chainId: number | null; token?: string }
  | { kind: 'connect'; uri: string }
  | { kind: 'otherNetwork'; chainId: number }
  | { kind: 'unknown' };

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
  return recipient && ADDRESS.test(recipient) ? { kind: 'address', address: recipient, chainId, token: pay[1]! } : { kind: 'unknown' };
}

export const receivePayload = (address: string, chainId: number = APP_CHAIN_ID) => `ethereum:${address}@${chainId}`;

const NATIVE: Readonly<Record<number, { symbol: string; decimals: number }>> = {
  84532: { symbol: 'ETH', decimals: 18 },
  421614: { symbol: 'ETH', decimals: 18 },
  31337: { symbol: 'ETH', decimals: 18 },
};
export const nativeCurrency = (chainId: number = APP_CHAIN_ID) => (Object.hasOwn(NATIVE, chainId) ? NATIVE[chainId]! : null);

export function tokenAmount(baseUnits: string, decimals: number | null, rawUnits: (amount: string) => string): string {
  return decimals === null ? rawUnits(baseUnits) : formatUnits(BigInt(baseUnits), decimals);
}

export function exactUnits(units: bigint, decimals: number): string {
  const negative = units < 0n;
  const digits = (negative ? -units : units).toString().padStart(decimals + 1, '0');
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = decimals > 0 ? digits.slice(digits.length - decimals).replace(/0+$/, '') : '';
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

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

export const toHexValue = (units: bigint) => `0x${units.toString(16)}`;

export function transferCalldata(to: string, units: bigint): string {
  const word = (hex: string) => hex.padStart(64, '0');
  return `0xa9059cbb${word(to.slice(2).toLowerCase())}${word(units.toString(16))}`;
}

export function tokenLabel(token: { address: string; name: string }, all: ReadonlyArray<{ address: string; name: string }>): string {
  const shared = all.filter((other) => nameKey(other.name) === nameKey(token.name)).length > 1;
  return shared ? `${token.name} (${shortContract(token.address)})` : token.name;
}

function nameKey(name: string): string {
  return name
    .normalize('NFKC')
    .replace(/[\p{Cf}\p{Zs}\s]/gu, '')
    .toLowerCase();
}

export const shortContract = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;
