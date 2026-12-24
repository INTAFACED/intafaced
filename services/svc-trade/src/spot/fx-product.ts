import { TRADING_SCHEDULES } from '@intafaced/contracts/instruments';
import { type Market } from './types.js';

const FX_PRODUCT = 'fx' as const;

const FOREX_SETTLEMENT_SOCKET = 'socket.forex-settlement' as const;

export function isFxProduct(market: Pick<Market, 'assetClass'>): boolean {
  return market.assetClass === 'forex';
}

function fxHolidayCalendarPublished(): boolean {
  const schedule = TRADING_SCHEDULES['fx-global'];
  return schedule.kind === 'sessions' && schedule.holidays.length > 0;
}

export type FxNamedDegrade = {
  readonly product: typeof FX_PRODUCT;
  readonly separateFromSpot: true;
  readonly convert: 'refused';
  readonly matching: 'not_spot_book';
  readonly holidayCalendar: {
    readonly published: boolean;
    readonly residual: string;
  };
  readonly rail: {
    readonly published: false;
    readonly socket: typeof FOREX_SETTLEMENT_SOCKET;
  };
};

export function fxNamedDegrade(): FxNamedDegrade {
  const holidayPublished = fxHolidayCalendarPublished();
  return {
    product: FX_PRODUCT,
    separateFromSpot: true,
    convert: 'refused',
    matching: 'not_spot_book',
    holidayCalendar: {
      published: holidayPublished,
      residual: holidayPublished
        ? 'owner FX holiday calendar present'
        : 'owner FX holiday calendar unpublished — empty list is not "no holidays"; never invent days',
    },
    rail: { published: false, socket: FOREX_SETTLEMENT_SOCKET },
  };
}
