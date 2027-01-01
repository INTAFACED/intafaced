import type { VenueDepositRoute } from '../venue-wallet/venue-account-api';
import { toTokenUnits } from '../venue-wallet/venue-account-api';
import { exactUnits, nativeCurrency } from '../wallet/transfer';

const word = (answer: unknown): bigint | null =>
  typeof answer === 'string' && /^0x[0-9a-fA-F]{1,64}$/.test(answer) ? BigInt(answer) : null;

const balanceOfData = (owner: string) => `0x70a08231${owner.toLowerCase().replace(/^0x/, '').padStart(64, '0')}`;

export function gasToken(chainId: number): { symbol: string; decimals: number } {
  return nativeCurrency(chainId) ?? { symbol: `chain ${chainId} gas`, decimals: 18 };
}

export type Read = { known: true; units: bigint; amount: string } | { known: false };

export interface WalletFunds {
  asOf: string | null;
  block: string | null;
  token: Read;
  gas: Read;
}

const known = (units: bigint | null, decimals: number): Read =>
  units === null ? { known: false } : { known: true, units, amount: exactUnits(units, decimals) };

type FundsRead = (method: 'eth_getBlockByNumber' | 'eth_call' | 'eth_getBalance', params: unknown[]) => Promise<unknown>;

export async function readWalletFunds(read: FundsRead, route: VenueDepositRoute, owner: string): Promise<WalletFunds> {
  const block = (await read('eth_getBlockByNumber', ['latest', false]).catch(() => null)) as {
    number?: unknown;
    timestamp?: unknown;
  } | null;
  const number = word(block?.number ?? null);
  const time = word(block?.timestamp ?? null);
  if (number === null || time === null) return { asOf: null, block: null, token: { known: false }, gas: { known: false } };
  const at = `0x${number.toString(16)}`;
  const [token, gas] = await Promise.all([
    read('eth_call', [{ to: route.token, data: balanceOfData(owner) }, at]).then(word, () => null),
    read('eth_getBalance', [owner, at]).then(word, () => null),
  ]);
  return {
    asOf: new Date(Number(time) * 1000).toISOString(),
    block: number.toString(),
    token: known(token, route.tokenDecimals),
    gas: known(gas, gasToken(route.chainId).decimals),
  };
}

type FeeRead = (method: 'eth_estimateGas' | 'eth_gasPrice', params: unknown[]) => Promise<unknown>;

export async function estimateCallFee(
  read: FeeRead,
  chainId: number,
  call: { from: string; to: string; data?: string; value: string },
): Promise<Read> {
  const [gas, price] = await Promise.all([
    read('eth_estimateGas', [call]).then(word, () => null),
    read('eth_gasPrice', []).then(word, () => null),
  ]);
  if (gas === null || price === null) return { known: false };
  return known(gas * price, gasToken(chainId).decimals);
}

/**
 * What a deposit over Circle takes of a network, before the wallet has signed what the network would need to work it out. External: read on 1 January 2027
 * from 24 of them on Arbitrum One: 171,000 to 176,000.
 */
const CIRCLE_GAS = 200_000n;
export async function circleCallFee(read: FeeRead, chainId: number): Promise<Read> {
  const price = word(await read('eth_gasPrice', []).catch(() => null));
  return price === null ? { known: false } : known(CIRCLE_GAS * price, gasToken(chainId).decimals);
}

export type DepositStop =
  | { kind: 'amount' }
  | { kind: 'below_minimum'; minimum: string }
  | { kind: 'balance_unknown' }
  | { kind: 'not_enough'; balance: string }
  | { kind: 'no_gas'; fee: Read }
  | { kind: 'gas_short'; fee: Read; balance: string };

export function checkDeposit(input: {
  amount: string;
  route: VenueDepositRoute;
  funds: WalletFunds;
  fee: Read;
}): { ok: true; units: bigint } | { ok: false; stop: DepositStop } {
  const units = toTokenUnits(input.amount, input.route.tokenDecimals);
  if (units === null || units <= 0n) return { ok: false, stop: { kind: 'amount' } };
  const minimum = input.route.minimum ?? null;
  if (minimum !== null) {
    const floor = toTokenUnits(minimum, input.route.tokenDecimals);
    if (floor !== null && units < floor) return { ok: false, stop: { kind: 'below_minimum', minimum } };
  }
  if (!input.funds.token.known || !input.funds.gas.known) return { ok: false, stop: { kind: 'balance_unknown' } };
  if (units > input.funds.token.units) return { ok: false, stop: { kind: 'not_enough', balance: input.funds.token.amount } };
  if (input.funds.gas.units === 0n) return { ok: false, stop: { kind: 'no_gas', fee: input.fee } };
  if (input.fee.known && input.fee.units > input.funds.gas.units)
    return { ok: false, stop: { kind: 'gas_short', fee: input.fee, balance: input.funds.gas.amount } };
  return { ok: true, units };
}
