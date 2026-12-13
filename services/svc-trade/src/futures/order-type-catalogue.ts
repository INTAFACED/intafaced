import { CCXT_CAPABILITY_MATRIX, type CcxtCapabilityRow } from '../ccxt-capability-matrix.js';
import { FUTURES_RESTING_UNSUPPORTED } from './conditional-orders/resting.js';

const FUTURES_ORDER_TYPE_UNSUPPORTED = 'trade.order_type_unsupported';

const FUTURES_ORDER_TYPES = ['market', 'limit', 'post_only', 'scaled', 'twap'] as const;
const FUTURES_TIME_IN_FORCE = ['GTC', 'IOC', 'FOK', 'GTD'] as const;
const FUTURES_TICKET_FLAGS = ['reduceOnly', 'postOnly'] as const;

export type FuturesOrderTypeId = (typeof FUTURES_ORDER_TYPES)[number];
export type FuturesTimeInForce = (typeof FUTURES_TIME_IN_FORCE)[number];
export type FuturesTicketFlag = (typeof FUTURES_TICKET_FLAGS)[number];

export type CatalogueEntry<Id extends string> =
  | { readonly id: Id; readonly state: 'available' }
  | { readonly id: Id; readonly state: 'refused'; readonly code: string; readonly reason: string };

export interface FuturesOrderTypeCatalogue {
  readonly market: string;
  readonly orderTypes: readonly CatalogueEntry<FuturesOrderTypeId>[];
  readonly timeInForce: readonly CatalogueEntry<FuturesTimeInForce>[];
  readonly flags: readonly CatalogueEntry<FuturesTicketFlag>[];
}

const RESTING_REASON =
  'resting futures orders are unsupported: futures open and close at the accepted mark only, and a resting match does not update a futures position';
const OPEN_DOOR_REASON = 'the futures open door is not claimed as supported in the capability matrix';
const BOOK_TYPE_REASON = 'futures orders through the book are market or limit; this type is not offered on the futures book yet';
const BOOK_TIF_REASON =
  'a futures limit rests good-till-cancelled and a market order is immediate-or-cancel at the band edge; no other time in force is offered';

function refused<Id extends string>(id: Id, code: string, reason: string): CatalogueEntry<Id> {
  return { id, state: 'refused', code, reason };
}

function openDoorSupported(matrix: readonly CcxtCapabilityRow[]): boolean {
  const row = matrix.find((r) => r.name === 'openPosition');
  return row !== undefined && row.kind === 'supported';
}

export function buildFuturesOrderTypeCatalogue(
  marketSymbol: string,
  matrix: readonly CcxtCapabilityRow[] = CCXT_CAPABILITY_MATRIX,
  options: { readonly throughBook?: boolean } = {},
): FuturesOrderTypeCatalogue {
  if (options.throughBook === true) return bookCatalogue(marketSymbol);
  const open = openDoorSupported(matrix);
  const atMark = <Id extends string>(id: Id): CatalogueEntry<Id> =>
    open ? { id, state: 'available' } : refused(id, FUTURES_ORDER_TYPE_UNSUPPORTED, OPEN_DOOR_REASON);
  const resting = <Id extends string>(id: Id): CatalogueEntry<Id> => refused(id, FUTURES_RESTING_UNSUPPORTED, RESTING_REASON);
  return {
    market: marketSymbol,
    orderTypes: FUTURES_ORDER_TYPES.map((id) => (id === 'market' ? atMark(id) : resting(id))),
    timeInForce: FUTURES_TIME_IN_FORCE.map((id) => resting(id)),
    flags: FUTURES_TICKET_FLAGS.map((id) => (id === 'reduceOnly' ? atMark(id) : resting(id))),
  };
}

function bookCatalogue(marketSymbol: string): FuturesOrderTypeCatalogue {
  const available = <Id extends string>(id: Id): CatalogueEntry<Id> => ({ id, state: 'available' });
  return {
    market: marketSymbol,
    orderTypes: FUTURES_ORDER_TYPES.map((id) =>
      id === 'market' || id === 'limit' ? available(id) : refused(id, FUTURES_ORDER_TYPE_UNSUPPORTED, BOOK_TYPE_REASON),
    ),
    timeInForce: FUTURES_TIME_IN_FORCE.map((id) =>
      id === 'GTC' || id === 'IOC' ? available(id) : refused(id, FUTURES_ORDER_TYPE_UNSUPPORTED, BOOK_TIF_REASON),
    ),
    flags: FUTURES_TICKET_FLAGS.map((id) =>
      id === 'reduceOnly' ? available(id) : refused(id, FUTURES_ORDER_TYPE_UNSUPPORTED, BOOK_TYPE_REASON),
    ),
  };
}
