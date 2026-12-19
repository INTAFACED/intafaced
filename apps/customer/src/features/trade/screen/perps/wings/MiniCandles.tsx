import { useMemo } from 'react';
import type { VenueCandle } from '@intafaced/contracts/trade-venue-door';
import { dec, sub, ZERO, type Scaled } from '../../../../../data/decimal';
import { useVenueApi } from '../../../venue/VenueKit';
import { useVenueRead } from '../../../venue/shared-read';
import { percentOfWhole } from './figures';
import { wingsCopy } from './wings-copy';

const BARS = 72;
const MINI_MS = 60_000;

interface Placed {
  key: string;
  up: boolean;
  wickTop: string;
  wickTall: string;
  bodyTop: string;
  bodyTall: string;
}

function placed(candles: readonly VenueCandle[] | null): Placed[] {
  if (candles === null) return [];
  const read = candles.flatMap((one) => {
    const [open, high, low, close] = [dec(one.openPrice), dec(one.highPrice), dec(one.lowPrice), dec(one.closePrice)];
    return open === null || high === null || low === null || close === null ? [] : [{ key: one.openAt, open, high, low, close }];
  });
  const first = read[0];
  if (!first) return [];
  const top = read.reduce((most: Scaled, one) => (one.high > most ? one.high : most), first.high);
  const foot = read.reduce((least: Scaled, one) => (one.low < least ? one.low : least), first.low);
  const span = sub(top, foot);
  if (span <= ZERO) return [];
  const from = (price: Scaled) => percentOfWhole(sub(top, price), span);
  const tall = (a: Scaled, b: Scaled) => percentOfWhole(sub(a, b), span);
  return read.map(({ key, open, high, low, close }) => {
    const up = close >= open;
    return {
      key,
      up,
      wickTop: from(high),
      wickTall: tall(high, low),
      bodyTop: from(up ? close : open),
      bodyTall: tall(up ? close : open, up ? open : close),
    };
  });
}

export function MiniCandles({ symbol }: { symbol: string }) {
  const { t } = wingsCopy.useCopy();
  const venue = useVenueApi();
  const read = useVenueRead((signal) => venue.candles(symbol, '1h', BARS, signal), `wing-candles:${symbol}`, MINI_MS);
  const bars = useMemo(() => placed(read.data?.value ?? null), [read.data]);
  if (read.data === null) return <p className="wg-empty">{read.failure?.message ?? t('Reading')}</p>;
  if (bars.length === 0) return <p className="wg-empty">{t('No candles')}</p>;
  const wide = 100 / bars.length;
  return (
    <svg className="wg-candles" role="img" aria-label={t('Candles of', { symbol })}>
      {bars.map((bar, i) => (
        <g key={bar.key} data-direction={bar.up ? 'up' : 'down'}>
          <rect className="wg-wick" x={`${(i + 0.5) * wide}%`} y={bar.wickTop} width="1" height={bar.wickTall} />
          <rect className="wg-body" x={`${(i + 0.18) * wide}%`} y={bar.bodyTop} width={`${wide * 0.64}%`} height={bar.bodyTall} />
        </g>
      ))}
    </svg>
  );
}
