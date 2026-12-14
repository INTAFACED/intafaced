import { encodeFunctionData, formatUnits, getAddress, parseAbi, parseUnits, type Address, type PublicClient } from 'viem';
import type {
  ProtocolVenueAsset,
  ProtocolVenueBalances,
  ProtocolVenueBuild,
  ProtocolVenueBuildInput,
  ProtocolVenueSide,
} from '@intafaced/contracts';
import { VENUE_BAD_AMOUNT, VENUE_INSUFFICIENT_FREE, VENUE_UNSET } from '@intafaced/contracts/protocol-venue-funds';
import { isZeroAddress } from '../chain/availability.js';
import { planApproval } from '../amm/build.js';

export class VenueFundsRefusal extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(`${code}: ${message}`);
    this.name = 'VenueFundsRefusal';
  }
}

export const VENUE_FUNDS_ABI = parseAbi([
  'function baseToken() view returns (address)',
  'function quoteToken() view returns (address)',
  'function baseBal(address) view returns (uint256)',
  'function quoteBal(address) view returns (uint256)',
  'function reservedBase(address) view returns (uint256)',
  'function reservedQuote(address) view returns (uint256)',
  'function deposit(uint256 baseAmount, uint256 quoteAmount)',
  'function withdraw(uint256 baseAmount, uint256 quoteAmount)',
]);
const TOKEN_ABI = parseAbi([
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function allowance(address owner, address spender) view returns (uint256)',
]);

const VENUE_DECIMALS = 18;

export type VenueChain = Pick<PublicClient, 'readContract' | 'getChainId' | 'getBlockNumber'>;

export interface VenueFundsDeps {
  chain: () => VenueChain;
  venue: () => Address | null;
  directApproveReverts?: (token: Address, owner: Address, spender: Address, amount: bigint) => Promise<boolean>;
}

export function requireVenue(venue: Address | null): Address {
  if (venue === null || isZeroAddress(venue))
    throw new VenueFundsRefusal(
      VENUE_UNSET,
      'the trading venue is an owner setting (PROTOCOL_VENUE_ADDRESS) that is not set, so nothing can be moved into or out of it.',
    );
  return getAddress(venue);
}

type Reading = {
  venue: Address;
  chainId: number;
  account: Address;
  blockNumber: bigint;
  assets: Record<ProtocolVenueSide, { token: Address; symbol: string | null; decimals: number; total: bigint; reserved: bigint }>;
};

async function read(chain: VenueChain, venue: Address, account: Address): Promise<Reading> {
  const blockNumber = await chain.getBlockNumber();
  const at = <T>(address: Address, abi: typeof VENUE_FUNDS_ABI | typeof TOKEN_ABI, functionName: string, args: unknown[] = []) =>
    chain.readContract({ address, abi, functionName, args, blockNumber } as never) as Promise<T>;
  const [chainId, baseToken, quoteToken, baseBal, quoteBal, reservedBase, reservedQuote] = await Promise.all([
    chain.getChainId(),
    at<Address>(venue, VENUE_FUNDS_ABI, 'baseToken'),
    at<Address>(venue, VENUE_FUNDS_ABI, 'quoteToken'),
    at<bigint>(venue, VENUE_FUNDS_ABI, 'baseBal', [account]),
    at<bigint>(venue, VENUE_FUNDS_ABI, 'quoteBal', [account]),
    at<bigint>(venue, VENUE_FUNDS_ABI, 'reservedBase', [account]),
    at<bigint>(venue, VENUE_FUNDS_ABI, 'reservedQuote', [account]),
  ]);
  const facts = async (token: Address) => {
    const [symbol, decimals] = await Promise.all([
      at<string>(token, TOKEN_ABI, 'symbol').catch(() => null),
      at<number>(token, TOKEN_ABI, 'decimals'),
    ]);
    return { token: getAddress(token), symbol, decimals: Number(decimals) };
  };
  const [base, quote] = await Promise.all([facts(baseToken), facts(quoteToken)]);
  return {
    venue,
    chainId,
    account,
    blockNumber,
    assets: {
      base: { ...base, total: baseBal, reserved: reservedBase },
      quote: { ...quote, total: quoteBal, reserved: reservedQuote },
    },
  };
}

const show = (wad: bigint) => formatUnits(wad, VENUE_DECIMALS);

function freeOf(asset: { total: bigint; reserved: bigint }): bigint {
  const free = asset.total - asset.reserved;
  if (free < 0n) throw new Error(`the venue reports more reserved (${asset.reserved}) than held (${asset.total})`);
  return free;
}

function assetRow(side: ProtocolVenueSide, a: Reading['assets'][ProtocolVenueSide]): ProtocolVenueAsset {
  return {
    side,
    token: { address: a.token, symbol: a.symbol, decimals: a.decimals },
    total: show(a.total),
    reserved: show(a.reserved),
    free: show(freeOf(a)),
  };
}

export async function venueBalances(deps: VenueFundsDeps, accountInput: string): Promise<ProtocolVenueBalances> {
  const venue = requireVenue(deps.venue());
  const r = await read(deps.chain(), venue, getAddress(accountInput));
  return {
    venue,
    chainId: r.chainId,
    account: r.account,
    blockNumber: r.blockNumber.toString(),
    assets: [assetRow('base', r.assets.base), assetRow('quote', r.assets.quote)],
  };
}

function venueAmount(amount: string, tokenDecimals: number): { wad: bigint; units: bigint } {
  const wad = parseUnits(amount, VENUE_DECIMALS);
  if (wad <= 0n) throw new VenueFundsRefusal(VENUE_BAD_AMOUNT, 'the amount must be more than zero.');
  if (tokenDecimals !== 18 && tokenDecimals !== 6)
    throw new VenueFundsRefusal(VENUE_BAD_AMOUNT, `the venue moves only 6- or 18-decimal tokens; this one has ${tokenDecimals}.`);
  const scale = 10n ** BigInt(VENUE_DECIMALS - tokenDecimals);
  if (wad % scale !== 0n)
    throw new VenueFundsRefusal(
      VENUE_BAD_AMOUNT,
      `the token has ${tokenDecimals} decimals, so the amount can have at most ${tokenDecimals}.`,
    );
  return { wad, units: wad / scale };
}

function pair(side: ProtocolVenueSide, wad: bigint): readonly [bigint, bigint] {
  return side === 'base' ? [wad, 0n] : [0n, wad];
}

function label(a: { symbol: string | null; token: Address }): string {
  return a.symbol ?? a.token;
}

export async function buildVenueDeposit(deps: VenueFundsDeps, input: ProtocolVenueBuildInput): Promise<ProtocolVenueBuild> {
  const venue = requireVenue(deps.venue());
  const chain = deps.chain();
  const account = getAddress(input.account);
  const r = await read(chain, venue, account);
  const asset = r.assets[input.side];
  const { wad, units } = venueAmount(input.amount, asset.decimals);
  const current = (await chain.readContract({
    address: asset.token,
    abi: TOKEN_ABI,
    functionName: 'allowance',
    args: [account, venue],
    blockNumber: r.blockNumber,
  })) as bigint;
  const directChangeReverts =
    current > 0n && current < units && deps.directApproveReverts
      ? await deps.directApproveReverts(asset.token, account, venue, units)
      : false;
  const approval = planApproval({ token: asset.token, spender: venue, amount: units, current, unlimited: false, directChangeReverts });
  const deposit = {
    to: venue,
    data: encodeFunctionData({ abi: VENUE_FUNDS_ABI, functionName: 'deposit', args: pair(input.side, wad) }),
    value: '0',
    summary: `deposit(${show(wad)} ${label(asset)}) into the venue`,
  };
  return {
    kind: 'deposit',
    venue,
    chainId: r.chainId,
    account,
    side: input.side,
    token: { address: asset.token, symbol: asset.symbol, decimals: asset.decimals },
    amount: show(wad),
    free: show(freeOf(asset)),
    blockNumber: r.blockNumber.toString(),
    calls: [...approval.calls.map((c) => ({ to: c.to, data: c.data, value: c.value, summary: c.summary })), deposit],
  };
}

export async function buildVenueWithdraw(deps: VenueFundsDeps, input: ProtocolVenueBuildInput): Promise<ProtocolVenueBuild> {
  const venue = requireVenue(deps.venue());
  const account = getAddress(input.account);
  const r = await read(deps.chain(), venue, account);
  const asset = r.assets[input.side];
  const { wad } = venueAmount(input.amount, asset.decimals);
  const free = freeOf(asset);
  if (wad > free)
    throw new VenueFundsRefusal(
      VENUE_INSUFFICIENT_FREE,
      `${show(wad)} ${label(asset)} is more than is free (${show(free)} free). Funds reserved by open orders can't be withdrawn.`,
    );
  return {
    kind: 'withdraw',
    venue,
    chainId: r.chainId,
    account,
    side: input.side,
    token: { address: asset.token, symbol: asset.symbol, decimals: asset.decimals },
    amount: show(wad),
    free: show(free),
    blockNumber: r.blockNumber.toString(),
    calls: [
      {
        to: venue,
        data: encodeFunctionData({ abi: VENUE_FUNDS_ABI, functionName: 'withdraw', args: pair(input.side, wad) }),
        value: '0',
        summary: `withdraw(${show(wad)} ${label(asset)}) from the venue`,
      },
    ],
  };
}
