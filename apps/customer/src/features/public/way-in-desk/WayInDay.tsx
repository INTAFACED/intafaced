import { Pane, PaneEmpty, Skel } from '@intafaced/ui/app';
import { dates, marketName } from '../../../data';
import { useVenueDays } from '../../../data/venue-day';
import { defineCopy } from '../../../shared/i18n';
import { HistoryChart } from '../../../shared/HistoryChart';
import { usePreferences } from '../../../shared/preferences';

const messages = {
  title: '{pair}, last 24 hours',
  sub: 'The busiest market now, hour by hour',
  label: '{pair} price over a day',
  none: 'No hourly prices for {pair} in the last 24 hours.',
} as const;

const dayCopy: ReturnType<typeof defineCopy<typeof messages>> = defineCopy('customer.way-in-day', messages, {
  es: {
    title: '{pair}, últimas 24 horas',
    sub: 'El mercado con más volumen ahora, hora a hora',
    label: 'Precio de {pair} en un día',
    none: 'No hay precios por hora de {pair} en las últimas 24 horas.',
  },
  fr: {
    title: '{pair}, dernières 24 heures',
    sub: 'Le marché le plus actif maintenant, heure par heure',
    label: 'Prix de {pair} sur une journée',
    none: 'Aucun prix horaire pour {pair} sur les dernières 24 heures.',
  },
});

export default function WayInDay({
  symbol,
  quote,
  tickSize,
  fill = true,
}: {
  symbol: string;
  quote: string;
  tickSize: string;
  fill?: boolean;
}) {
  const { t } = dayCopy.useCopy();
  const { timeZone } = usePreferences();
  const read = useVenueDays([symbol]);
  const pair = marketName(symbol);
  const candles = read.status === 'ready' ? (read.data[symbol]?.candles ?? []) : [];
  return (
    <Pane title={t('title', { pair })} sub={t('sub')} fill={fill} testId="way-in-day">
      <div className="wy-day">
        {read.status === 'loading' ? (
          <Skel rows={4} label={t('title', { pair })} />
        ) : candles.length < 2 ? (
          <PaneEmpty>{t('none', { pair })}</PaneEmpty>
        ) : (
          <HistoryChart
            kind="market"
            interval={3_600_000}
            quote={quote}
            tickSize={tickSize}
            label={t('label', { pair })}
            points={candles.map((c) => ({
              value: c.closePrice,
              open: c.openPrice,
              high: c.highPrice,
              low: c.lowPrice,
              volume: c.baseVolume,
              at: dates.stamp(c.openAt, timeZone),
              time: Date.parse(c.openAt),
              tick: dates.clock(c.openAt, timeZone, { bare: true }),
            }))}
          />
        )}
      </div>
    </Pane>
  );
}
