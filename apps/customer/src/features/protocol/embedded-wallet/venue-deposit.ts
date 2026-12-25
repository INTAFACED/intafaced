import type { VenueAssetRoute, VenueDepositRoute } from '../venue-wallet/venue-account-api';
import { depositCoin, toTokenUnits } from '../venue-wallet/venue-account-api';
import { exactUnits, nativeCurrency, transferCalldata } from '../wallet/transfer';
import type { ReadReceipt } from '../wallet/receipt';
import type { ChainReadMethod, WalletTransaction } from './provider-client';

export type ChainRead = (method: Exclude<ChainReadMethod, 'eth_getTransactionReceipt'>, params: unknown[]) => Promise<unknown>;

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

function depositCall(route: VenueDepositRoute, owner: string, units: bigint) {
  return { from: owner, to: route.token, data: transferCalldata(route.address, units), value: '0x0' };
}

type FeeRead = (method: 'eth_estimateGas' | 'eth_gasPrice', params: unknown[]) => Promise<unknown>;

export async function estimateNetworkFee(read: FeeRead, route: VenueDepositRoute, owner: string, units: bigint): Promise<Read> {
  return estimateCallFee(read, route.chainId, depositCall(route, owner, units));
}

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

export function depositTransaction(route: VenueDepositRoute, owner: string, units: bigint, nonce: number): WalletTransaction {
  const call = depositCall(route, owner, units);
  return { chainId: route.chainId, to: call.to, data: call.data, value: call.value, nonce };
}

export async function readNonce(read: ChainRead, owner: string): Promise<number | null> {
  const n = word(await read('eth_getTransactionCount', [owner, 'pending']).catch(() => null));
  return n === null || n > BigInt(Number.MAX_SAFE_INTEGER) ? null : Number(n);
}

export async function paidNetworkFee(
  readReceipt: ReadReceipt,
  hash: string,
  chainId: number,
): Promise<{ status: 'mined' | 'reverted'; fee: Read } | null> {
  const receipt = await readReceipt(hash).catch(() => null);
  if (!receipt) return null;
  const fee = receipt.fee === null ? ({ known: false } as const) : known(receipt.fee, gasToken(chainId).decimals);
  return { status: receipt.status === 'success' ? 'mined' : 'reverted', fee };
}

export type AssetWay = { kind: 'bridge' } | { kind: 'other_route'; network: string; how: string | null } | { kind: 'not_offered' };

/** The bridge takes a coin (USDC); `route.asset` is the venue's name for the balance it credits (USDC-PERP). */
const byBridge = (asset: string, route: VenueDepositRoute) => asset === depositCoin(route) || asset === route.asset;

/** The assets a person can deposit: the coin the bridge takes, then the others the venue publishes another route for. */
export function depositable(route: VenueDepositRoute, routes: readonly VenueAssetRoute[]): { asset: string; by: string | null }[] {
  const others = routes.flatMap((r) => (r.network && !byBridge(r.asset, route) ? [{ asset: r.asset, by: r.network }] : []));
  return [{ asset: depositCoin(route), by: null }, ...others];
}

/** The venue's own spelling of an asset name a person typed, or what they typed when the venue lists no such asset. */
export function namedAsset(typed: string, route: VenueDepositRoute, routes: readonly VenueAssetRoute[]): string {
  const names = [depositCoin(route), route.asset, ...routes.map((r) => r.asset)];
  return names.find((n) => n === typed) ?? names.find((n) => n.toLowerCase() === typed.toLowerCase()) ?? typed;
}

export function assetWay(asset: string, route: VenueDepositRoute, routes: readonly VenueAssetRoute[]): AssetWay {
  if (byBridge(asset, route)) return { kind: 'bridge' };
  const published = routes.find((r) => r.asset === asset);
  if (published?.network) return { kind: 'other_route', network: published.network, how: published.how };
  return { kind: 'not_offered' };
}
