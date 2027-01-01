import { ADDRESS, APP_CHAIN_ID } from './eip1193';

const NAME = /^(?!0x)[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)+$/i;

export type Destination = { kind: 'empty' } | { kind: 'address'; address: string } | { kind: 'name'; name: string } | { kind: 'invalid' };

export function readDestination(input: string): Destination {
  const text = input.trim();
  if (text === '') return { kind: 'empty' };
  if (ADDRESS.test(text)) return { kind: 'address', address: text };
  if (NAME.test(text)) return { kind: 'name', name: text.toLowerCase() };
  return { kind: 'invalid' };
}

export const lastFour = (address: string) => address.slice(-4).toLowerCase();

export const isContractCode = (code: string) => code !== '0x' && code !== '0x0' && code.length > 2;

const NATIVE: Readonly<Record<number, { symbol: string; decimals: number }>> = {
  84532: { symbol: 'ETH', decimals: 18 },
  421614: { symbol: 'ETH', decimals: 18 },
  // where dollars go in and out of the real exchange
  42161: { symbol: 'ETH', decimals: 18 },
  31337: { symbol: 'ETH', decimals: 18 },
};
export const nativeCurrency = (chainId: number = APP_CHAIN_ID) => (Object.hasOwn(NATIVE, chainId) ? NATIVE[chainId]! : null);

export function exactUnits(units: bigint, decimals: number): string {
  const negative = units < 0n;
  const digits = (negative ? -units : units).toString().padStart(decimals + 1, '0');
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = decimals > 0 ? digits.slice(digits.length - decimals).replace(/0+$/, '') : '';
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

export function transferCalldata(to: string, units: bigint): string {
  const word = (hex: string) => hex.padStart(64, '0');
  return `0xa9059cbb${word(to.slice(2).toLowerCase())}${word(units.toString(16))}`;
}
