import { useMemo, useState, type ReactNode } from 'react';
import { TIMEFRAME_MS } from '@intafaced/exchange-contract/schemas';
import { BookLadder, Button, StateBlock, TradeTape } from '@intafaced/ui/lit';
import { TabPanel, Tabs } from '@intafaced/ui/lit/templates';
import { displayAmount, formatAmount, parseAmount } from '../../../../shared/money';
import { fractionDigits } from '../../../../data/decimal';
import { usePreferences } from '../../../../shared/preferences';
import { useFreshAsOf, useFreshStep, useVenueRead } from '../../venue/shared-read';
import { liveCandles, useVenueBook, useVenueTape } from '../../venue/live-reads';
import type { VenueCandle, VenueMarket, VenuePrint } from '../../venue-api';
import { ReadProblem, VENUE_POLL_MS, useVenueApi } from '../../venue/VenueKit';
import { forwardFill, type OhlcvRow } from '../../../../data/derive';
import type { Candle } from '../../../../data/types';
import { CHART_INTERVALS, type ChartInterval } from '../chart/candles';
import { PriceChart, type ChartOrderLine } from '../chart/PriceChart';
import type { ChartOrderHost } from '../../../charts';
import { deskCopy } from './copy';
import { zoneName } from './time';
import { spotVenueCopy } from './venue-copy';
import { clockTime, stamp } from '../../../../shared/time';

const NO_LINES: readonly ChartOrderLine[] = [];
export const BOOK_DEPTH = 10;
export const TAPE_ROWS = 30;
export const CANDLE_LIMIT = 240;

export const intervalLabel = (interval: ChartInterval) => (interval === '1d' ? '1D' : interval === '1w' ? '1W' : interval);

export function venueChartCandles(
  rows: readonly VenueCandle[],
  interval: ChartInterval,
  nowMs: number,
  limit: number = CANDLE_LIMIT,
): Candle[] {
  const ohlcv: OhlcvRow[] = rows.map((c) => [Date.parse(c.openAt), c.openPrice, c.highPrice, c.lowPrice, c.closePrice, c.baseVolume]);
  if (interval === '1w') return ohlcv.map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v, filled: false }));
  const stepMs = TIMEFRAME_MS[interval];
  return forwardFill(ohlcv, { stepMs, nowMs, fromMs: Math.floor(nowMs / stepMs) * stepMs - (limit - 1) * stepMs }).slice(-limit);
}

export function spreadText(
  bid: string | undefined,
  ask: string | undefined,
  t: (key: 'Spread value', values: { spread: string; bps: string }) => string,
): string | undefined {
  if (!bid || !ask) return undefined;
  const b = parseAmount(bid);
  const diff = parseAmount(ask) - b;
  if (b <= 0n || diff < 0n) return undefined;
  const tenths = (diff * 100_000n) / b;
  return t('Spread value', { spread: formatAmount(diff), bps: `${tenths / 10n}.${tenths % 10n}` });
}

export function columnFormat(values: readonly string[], step: string): (value: string) => string {
  const cap = fractionDigits(step) ?? 0;
  const places = Math.min(cap, Math.max(0, ...values.map((v) => fractionDigits(v) ?? 0)));
  return (value) => displayAmount(value, places);
}

export function withDepth(asks: readonly VenueLevel[], bids: readonly VenueLevel[]) {
  const total = (levels: readonly VenueLevel[]) => levels.reduce((sum, l) => sum + parseAmount(l.amount), 0n);
  const whole = [total(asks), total(bids)].reduce((a, b) => (a > b ? a : b));
  const side = (levels: readonly VenueLevel[]) => {
    let running = 0n;
    return levels.map((l) => {
      running += parseAmount(l.amount);
      const milli = whole > 0n ? (running * 1000n) / whole : 0n;
      return { ...l, depth: formatAmount(milli * (parseAmount('1') / 1000n)) };
    });
  };
  return { asks: side(asks), bids: side(bids) };
}
type VenueLevel = { price: string; amount: string };
