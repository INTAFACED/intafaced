import {
  TRADE_ALGO_CANCEL,
  TRADE_ALGO_GET,
  TRADE_ALGO_LIST,
  TRADE_ALGO_PAUSE,
  TRADE_ALGO_POLICY,
  TRADE_ALGO_PROGRESS,
  TRADE_ALGO_RESUME,
} from '@intafaced/contracts/trade-algo-procedures';
import {
  TRADE_CONVERT_ACCEPT,
  TRADE_CONVERT_LIMITS,
  TRADE_CONVERT_LIMIT_CANCEL,
  TRADE_CONVERT_LIMIT_PLACE,
  TRADE_CONVERT_LIST,
  TRADE_CONVERT_PAIRS,
  TRADE_CONVERT_QUOTE,
  TRADE_CONVERT_ROUTE,
} from '@intafaced/contracts/trade-convert-procedures';
import {
  TRADE_OTC_CONVERT_BOUNDS,
  TRADE_OTC_CONVERT_QUOTE,
  TRADE_OTC_DESK_STATUS,
  TRADE_OTC_MAKERS_LIST,
  TRADE_OTC_SETTLE,
} from '@intafaced/contracts/trade-otc-procedures';
import { TRADE_RFQ_ACCEPT, TRADE_RFQ_GET } from '@intafaced/contracts/trade-rfq-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { router, TRPCError } from '@intafaced/contracts/trpc';
import { tradeRefusal } from './record-refusal.js';
import { TradeError } from './spot/types.js';

// The app's Convert form and its two unused order-tool calls still name these addresses, for a person whose account is
// not on a venue. We run no order book and no quote desk, so each of them is refused. They leave with that form.
function refuseWith(code: 'trade.convert_disabled' | 'trade.spot_disabled') {
  return (): never => {
    const cause = new TradeError('we run no order book, so nothing trades here', code);
    throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: cause.message, cause });
  };
}
const refuse = refuseWith('trade.convert_disabled');
const refuseAlgo = refuseWith('trade.spot_disabled');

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
const noMakers = () => ({ published: false, makers: [], selectCap: null, emptyLabel: 'No providers set' });
const noBounds = () => ({ convert: null, oneClickBuy: null });

export const ownBookDoors = {
  algo: router({
    policy: mountRecord(TRADE_ALGO_POLICY, refuseAlgo, tradeRefusal),
    list: mountRecord(TRADE_ALGO_LIST, refuseAlgo, tradeRefusal),
    get: mountRecord(TRADE_ALGO_GET, refuseAlgo, tradeRefusal),
    progress: mountRecord(TRADE_ALGO_PROGRESS, refuseAlgo, tradeRefusal),
    pause: mountRecord(TRADE_ALGO_PAUSE, refuseAlgo, tradeRefusal),
    resume: mountRecord(TRADE_ALGO_RESUME, refuseAlgo, tradeRefusal),
    cancel: mountRecord(TRADE_ALGO_CANCEL, refuseAlgo, tradeRefusal),
  }),
  convert: router({
    pairs: mountRecord(TRADE_CONVERT_PAIRS, refuse, tradeRefusal),
    limits: mountRecord(TRADE_CONVERT_LIMITS, refuse, tradeRefusal),
    limitPlace: mountRecord(TRADE_CONVERT_LIMIT_PLACE, refuse, tradeRefusal),
    limitCancel: mountRecord(TRADE_CONVERT_LIMIT_CANCEL, refuse, tradeRefusal),
    route: mountRecord(TRADE_CONVERT_ROUTE, refuse, tradeRefusal),
    list: mountRecord(TRADE_CONVERT_LIST, refuse, tradeRefusal),
    quote: mountRecord(TRADE_CONVERT_QUOTE, refuse, tradeRefusal),
    accept: mountRecord(TRADE_CONVERT_ACCEPT, refuse, tradeRefusal),
  }),
  otc: router({
    makers: router({ list: mountRecord(TRADE_OTC_MAKERS_LIST, noMakers, tradeRefusal) }),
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
