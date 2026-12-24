import {
  TRADE_OTC_CONVERT_BOUNDS,
  TRADE_OTC_CONVERT_QUOTE,
  TRADE_OTC_DESK_STATUS,
  TRADE_OTC_SETTLE,
} from '@intafaced/contracts/trade-otc-procedures';
import { TRADE_RFQ_ACCEPT, TRADE_RFQ_GET } from '@intafaced/contracts/trade-rfq-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { router, TRPCError } from '@intafaced/contracts/trpc';
import { tradeRefusal } from './record-refusal.js';
import { TradeError } from './spot/types.js';

// The app's pages for large amounts and for requested quotes still name these addresses. We run no order book and no quote
// desk (project-state decision PR #5488), so each of them is refused. They leave with those pages.
const refuse = (): never => {
  const cause = new TradeError('we run no order book, so nothing trades here', 'trade.convert_disabled');
  throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: cause.message, cause });
};

// The page for large amounts reads these three before it offers anything, and says from them that the desk is closed.
const NO_DESK = 'OTC quotes are not available yet: the spread, minimum stake, and counterparty are not set.';
const NO_OUTSIDE_MAKER = 'Sending this OTC trade to an outside maker is not available yet. Only the platform can be the counterparty.';
const NO_REFERENCE_PRICE = 'A live OTC reference price is not available yet. The desk will not guess a price.';
const closedDesk = () => ({
  published: false,
  statusLine: 'published=0 residual=otc_desk_law_unset',
  residual: NO_DESK,
  assets: null,
  minTier: null,
  makerRouting: { published: false as const, socket: 'socket.otc-maker-routing' as const, residual: NO_OUTSIDE_MAKER },
  midFeed: {
    wiring: 'flag_off' as const,
    published: false as const,
    socket: 'socket.otc-mid-feed' as const,
    residual: NO_REFERENCE_PRICE,
    bootMapAllowed: true as const,
    liveObservationFeed: false as const,
  },
  residuals: {
    deskLaw: NO_DESK,
    assets: NO_DESK,
    minTier: NO_DESK,
    makerRouting: NO_OUTSIDE_MAKER,
    midFeed: NO_REFERENCE_PRICE,
  },
});
const noBounds = () => ({ convert: null, oneClickBuy: null });

export const ownBookDoors = {
  otc: router({
    deskStatus: mountRecord(TRADE_OTC_DESK_STATUS, closedDesk, tradeRefusal),
    convertBounds: mountRecord(TRADE_OTC_CONVERT_BOUNDS, noBounds, tradeRefusal),
    convertQuote: mountRecord(TRADE_OTC_CONVERT_QUOTE, refuse, tradeRefusal),
    settle: mountRecord(TRADE_OTC_SETTLE, refuse, tradeRefusal),
  }),
  rfq: router({
    get: mountRecord(TRADE_RFQ_GET, refuse, tradeRefusal),
    accept: mountRecord(TRADE_RFQ_ACCEPT, refuse, tradeRefusal),
  }),
};
