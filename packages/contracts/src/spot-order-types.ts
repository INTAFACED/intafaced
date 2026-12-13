import { z } from 'zod';

export const SPOT_ORDER_TYPES_PATH = '/api/v1/order-types' as const;

export const SPOT_TICKET_ORDER_TYPES = ['limit', 'stop_limit', 'stop_market', 'oco', 'bracket', 'oto', 'market'] as const;
export type SpotTicketOrderType = (typeof SPOT_TICKET_ORDER_TYPES)[number];

export const SPOT_REFUSED_ORDER_TYPES = ['trailing_stop'] as const;
export type SpotRefusedOrderType = (typeof SPOT_REFUSED_ORDER_TYPES)[number];

export const VENUE_SPOT_ORDER_TYPES = ['limit', 'market'] as const;
export type VenueSpotOrderType = (typeof VENUE_SPOT_ORDER_TYPES)[number];

export const VENUE_SPOT_OTHER_ORDER_TYPES = ['stop_limit', 'stop', 'take_profit', 'trailing_stop'] as const;
export type VenueSpotOtherOrderType = (typeof VENUE_SPOT_OTHER_ORDER_TYPES)[number];

export const VENUE_SPOT_TIME_IN_FORCE = ['GTC', 'IOC', 'FOK', 'ALO', 'GTD'] as const;
export type VenueSpotTimeInForce = (typeof VENUE_SPOT_TIME_IN_FORCE)[number];

export const VENUE_SPOT_ORDER_TYPE_NOT_OFFERED = 'trade.venue.not_offered' as const;

export const SPOT_TIME_IN_FORCE = ['GTC', 'GTD', 'PO', 'IOC', 'FOK'] as const;
export type SpotTimeInForce = (typeof SPOT_TIME_IN_FORCE)[number];

const ALL_SPOT_TIME_IN_FORCE = ['GTC', 'GTD', 'PO', 'IOC', 'FOK', 'ALO'] as const;
export const ALL_SPOT_REFUSED_ORDER_TYPES = ['trailing_stop', 'stop_limit', 'stop', 'take_profit'] as const;
export type AnySpotRefusedOrderType = (typeof ALL_SPOT_REFUSED_ORDER_TYPES)[number];

export const SPOT_ORDER_TYPE_UNSUPPORTED = 'trade.order_type_unsupported' as const;

export type SpotBodyType = 'limit' | 'market' | 'stop' | 'stop_limit';

export interface SpotOrderTypeSend {
  readonly type: readonly SpotBodyType[];
  readonly fields: readonly string[];
  readonly example: Readonly<Record<string, unknown>>;
}

const base = (id: string) => ({ symbol: 'BTC/USDT', side: 'buy', amount: '0.001', clientOrderId: `TEST-example-${id}` });

export const SPOT_ORDER_TYPE_SEND: Readonly<
  Record<SpotTicketOrderType, { send: SpotOrderTypeSend; timeInForce: readonly SpotTimeInForce[] }>
> = {
  limit: {
    send: { type: ['limit'], fields: ['price'], example: { ...base('limit'), type: 'limit', price: '100', timeInForce: 'GTC' } },
    timeInForce: ['GTC', 'GTD', 'PO', 'IOC', 'FOK'],
  },
  stop_limit: {
    send: {
      type: ['stop_limit'],
      fields: ['price', 'stopPrice'],
      example: { ...base('stop_limit'), type: 'stop_limit', price: '101', stopPrice: '100', timeInForce: 'GTC' },
    },
    timeInForce: ['GTC'],
  },
  stop_market: {
    send: {
      type: ['stop'],
      fields: ['stopPrice'],
      example: { ...base('stop_market'), type: 'stop', stopPrice: '100', timeInForce: 'GTC' },
    },
    timeInForce: ['GTC'],
  },
  oco: {
    send: {
      type: ['limit'],
      fields: ['price', 'oco', 'takeProfit', 'stopLoss'],
      example: {
        ...base('oco'),
        type: 'limit',
        price: '120',
        timeInForce: 'GTC',
        oco: true,
        takeProfit: { stopPrice: '90' },
        stopLoss: { stopPrice: '110', price: '120' },
      },
    },
    timeInForce: ['GTC'],
  },
  bracket: {
    send: {
      type: ['market', 'limit'],
      fields: ['bracket', 'takeProfit', 'stopLoss'],
      example: {
        ...base('bracket'),
        type: 'market',
        timeInForce: 'GTC',
        bracket: true,
        takeProfit: { stopPrice: '110' },
        stopLoss: { stopPrice: '90' },
      },
    },
    timeInForce: ['IOC', 'FOK', 'GTC'],
  },
  oto: {
    send: {
      type: ['limit'],
      fields: ['price', 'oto', 'close'],
      example: { ...base('oto'), type: 'limit', price: '100', timeInForce: 'GTC', oto: true, close: { price: '110' } },
    },
    timeInForce: ['GTC', 'IOC', 'FOK'],
  },
  market: {
    send: { type: ['market'], fields: [], example: { ...base('market'), type: 'market', timeInForce: 'GTC' } },
    timeInForce: ['GTC', 'FOK'],
  },
};

const sendSchema = z.object({
  type: z.array(z.enum(['limit', 'market', 'stop', 'stop_limit'])).min(1),
  fields: z.array(z.string()),
  example: z.record(z.string(), z.unknown()),
});

export const spotOrderTypesSchema = z.object({
  source: z.enum(['book', 'venue']).optional(),
  symbol: z.string().min(1).optional(),
  accepted: z.array(
    z.object({
      id: z.enum(SPOT_TICKET_ORDER_TYPES),
      send: sendSchema,
      timeInForce: z.array(z.enum(ALL_SPOT_TIME_IN_FORCE)).min(1),
    }),
  ),
  refused: z.array(z.object({ id: z.enum(ALL_SPOT_REFUSED_ORDER_TYPES), code: z.string().min(1) })),
});
export type SpotOrderTypes = z.infer<typeof spotOrderTypesSchema>;

export function spotOrderTypes(): SpotOrderTypes {
  return {
    accepted: SPOT_TICKET_ORDER_TYPES.map((id) => ({
      id,
      send: {
        type: [...SPOT_ORDER_TYPE_SEND[id].send.type],
        fields: [...SPOT_ORDER_TYPE_SEND[id].send.fields],
        example: { ...SPOT_ORDER_TYPE_SEND[id].send.example },
      },
      timeInForce: [...SPOT_ORDER_TYPE_SEND[id].timeInForce],
    })),
    refused: SPOT_REFUSED_ORDER_TYPES.map((id) => ({ id, code: SPOT_ORDER_TYPE_UNSUPPORTED })),
  };
}

export interface VenueSpotMarketOrderCapabilities {
  readonly symbol: string;
  readonly kind: 'spot' | 'perpetual';
  readonly orderTypes: readonly string[];
  readonly timeInForce: readonly string[];
}

export function venueSpotOrderTypes(
  market: Pick<VenueSpotMarketOrderCapabilities, 'symbol' | 'orderTypes' | 'timeInForce'>,
): SpotOrderTypes {
  const offeredTypes = market.orderTypes.filter((id): id is VenueSpotOrderType => id === 'limit' || id === 'market');
  const venueTifs: readonly string[] = VENUE_SPOT_TIME_IN_FORCE;
  const offeredTifs = market.timeInForce.filter((t): t is VenueSpotTimeInForce => venueTifs.includes(t));
  const limitTifs: VenueSpotTimeInForce[] = offeredTifs.length > 0 ? offeredTifs : ['GTC'];
  const marketTif: VenueSpotTimeInForce = offeredTifs.includes('IOC') ? 'IOC' : (limitTifs[0] ?? 'IOC');

  const venueBase = (id: VenueSpotOrderType, timeInForce: VenueSpotTimeInForce) => ({
    kind: 'place_order',
    symbol: market.symbol,
    side: 'buy',
    type: id,
    amount: '0.001',
    price: '100',
    timeInForce,
    reduceOnly: false,
    builderFee: null,
    clientOrderKey: `TEST-example-${id}`,
  });

  return {
    source: 'venue',
    symbol: market.symbol,
    accepted: offeredTypes.map((id) =>
      id === 'limit'
        ? {
            id,
            send: {
              type: ['limit'],
              fields: ['price', 'timeInForce'],
              example: venueBase('limit', limitTifs[0] ?? 'GTC'),
            },
            timeInForce: [...limitTifs],
          }
        : {
            id,
            send: {
              type: ['market'],
              fields: ['price'],
              example: venueBase('market', marketTif),
            },
            timeInForce: [marketTif],
          },
    ),
    refused: VENUE_SPOT_OTHER_ORDER_TYPES.filter((id) => !market.orderTypes.includes(id)).map((id) => ({
      id,
      code: VENUE_SPOT_ORDER_TYPE_NOT_OFFERED,
    })),
  };
}
