import { createHash } from 'node:crypto';
import type { Principal } from '@intafaced/auth';
import { div, type Amount } from '@intafaced/ledger-client';

export const COPY_AUTO_MIRROR_PLACE_SOCKET = 'socket.copy-auto-mirror-place' as const;

export const COPY_AUTO_MIRROR_PLACE_RESIDUAL =
  'trade.copy auto-mirror place into spot is refuse-closed until TRADE_COPY_PLACE_MIRROR is on and the follower place port is wired — never invent fills';

export const COPY_PLACE_DISABLED_RESIDUAL = 'TRADE_COPY_PLACE_MIRROR is off — refuse-closed (never silent skip of copy.placeMirror)';

export const COPY_PAPER_LIVE_RESIDUAL = 'Paper leader fills cannot place a live follower order — refuse-closed (never mix paper into live)';

export const COPY_MIRROR_CLIENT_ORDER_ID_MAX = 64;

export type PlaceFollowerOrderInput = {
  readonly followId?: string;
  readonly symbol?: string;
  readonly marketId?: string;
  readonly side: 'buy' | 'sell';
  readonly qty: Amount;
  readonly price: Amount;
  readonly clientOrderId: string;
};

export type PlaceFollowerOrderPort = (principal: Principal, input: PlaceFollowerOrderInput) => Promise<{ orderId: string }>;

export type InspectCopyMarket = (symbol: string) => Promise<{ paper: boolean; lotSize?: Amount } | null>;

export function parseCopyPlaceMirrorFlag(raw: string | boolean | undefined | null): boolean {
  if (typeof raw === 'boolean') return raw;
  const v = (raw ?? '').trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'on' || v === 'yes';
}

export function autoMirrorPlaceStatus(enabled: boolean) {
  return {
    published: enabled,
    socket: COPY_AUTO_MIRROR_PLACE_SOCKET,
    residual: enabled ? null : COPY_PLACE_DISABLED_RESIDUAL,
  };
}

export function copyMirrorClientOrderId(followId: string, fillId: string): string {
  const readable = `copy-mirror:${followId}:${fillId}`;
  if (readable.length <= COPY_MIRROR_CLIENT_ORDER_ID_MAX) return readable;
  return createHash('sha256').update(readable).digest('hex').slice(0, COPY_MIRROR_CLIENT_ORDER_ID_MAX);
}

export function copyLimitPriceFromPlan(qty: Amount, notional: Amount): Amount {
  return div(notional, qty, 'half-up');
}
