import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';

export const OI_LIMIT_UNSET = 'trade.oi_limit_unset';
const OI_LIMIT = 'trade.oi_limit';
const OI_SHARE_LIMIT = 'trade.oi_share_limit';
export const OI_ROOM_UNAVAILABLE = 'trade.oi_room_unavailable';

const OI_LIMIT_HTTP_STATUS = 422;

const BPS = 10_000n;

export interface OpenInterestLimits {
  readonly limit: Amount;
  readonly shareBps: number;
}

export interface OpenInterestRoom {
  readonly limit: Amount;
  readonly shareBps: number;
  readonly accountCap: Amount;
  readonly marketCommitted: Amount;
  readonly accountCommitted: Amount;
  readonly room: Amount;
  readonly binding: 'account' | 'market';
}

export interface OpenInterestRefusal {
  readonly code: string;
  readonly message: string;
  readonly status: number;
}

export function readOpenInterestLimits(
  row: { readonly oiLimit: string | null; readonly oiShareBps: string | null } | null,
): OpenInterestLimits | null {
  if (row?.oiLimit == null || row.oiShareBps == null) return null;
  let limit: Amount;
  try {
    limit = parseAmount(row.oiLimit);
  } catch {
    return null;
  }
  const shareBps = /^\d+$/.test(row.oiShareBps) ? Number(row.oiShareBps) : NaN;
  if (limit < 0n || !Number.isSafeInteger(shareBps) || shareBps < 1 || shareBps > 10_000) return null;
  return { limit, shareBps };
}

export function openInterestUnsetRefusal(symbol: string): OpenInterestRefusal {
  return {
    code: OI_LIMIT_UNSET,
    message: `no open-interest limit is published for ${symbol}, so no open can be sized against it; nothing was held`,
    status: 503,
  };
}

export function openInterestRoom(input: {
  readonly limits: OpenInterestLimits;
  readonly marketCommitted: Amount;
  readonly accountCommitted: Amount;
  readonly lotSize: Amount | null;
}): OpenInterestRoom {
  const { limit, shareBps } = input.limits;
  const accountCap = ((limit * BigInt(shareBps)) / BPS) as Amount;
  const accountLeft = accountCap - input.accountCommitted;
  const marketLeft = limit - input.marketCommitted;
  const binding = accountLeft <= marketLeft ? 'account' : 'market';
  const left = binding === 'account' ? accountLeft : marketLeft;
  const positive = left > 0n ? left : 0n;
  const lot = input.lotSize != null && input.lotSize > 0n ? input.lotSize : null;
  const room = (lot ? positive - (positive % lot) : positive) as Amount;
  return {
    limit,
    shareBps,
    accountCap,
    marketCommitted: input.marketCommitted,
    accountCommitted: input.accountCommitted,
    room,
    binding,
  };
}

function percent(bps: number): string {
  return `${Math.floor(bps / 100)}${bps % 100 === 0 ? '' : `.${String(bps % 100).padStart(2, '0')}`}%`;
}

export function openInterestRefusal(room: OpenInterestRoom, qty: Amount, baseAsset: string): OpenInterestRefusal | null {
  const accountAfter = room.accountCommitted + qty;
  const marketAfter = room.marketCommitted + qty;
  const overAccount = accountAfter > room.accountCap;
  const overMarket = marketAfter > room.limit;
  if (!overAccount && !overMarket) return null;
  const left = `room left ${formatAmount(room.room)} ${baseAsset}`;
  if (overAccount && (room.binding === 'account' || !overMarket)) {
    return {
      code: OI_SHARE_LIMIT,
      status: OI_LIMIT_HTTP_STATUS,
      message:
        `this order would take your open interest on this market to ${formatAmount(accountAfter)} ${baseAsset}, past the ` +
        `${formatAmount(room.accountCap)} ${baseAsset} one account may hold (${percent(room.shareBps)} of the market's ` +
        `limit of ${formatAmount(room.limit)} ${baseAsset}); ${left}`,
    };
  }
  return {
    code: OI_LIMIT,
    status: OI_LIMIT_HTTP_STATUS,
    message:
      `this order would take the market's open interest to ${formatAmount(marketAfter)} ${baseAsset}, past its limit ` +
      `of ${formatAmount(room.limit)} ${baseAsset}; ${left}`,
  };
}
