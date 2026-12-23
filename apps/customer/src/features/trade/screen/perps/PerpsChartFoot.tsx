import { memo, useId, useRef, useState, type RefObject } from 'react';
import { Button, Menu, Tooltip, TooltipContent, TooltipTrigger, moveFocusByArrow } from '@intafaced/ui/lit';
import { useAppProduct } from '@intafaced/ui/product';
import { chartsHref, type ChartHost } from '../../../charts';
import type { VenueMarket } from '../../venue-api';
import { intervalLabel, intervalMs, withInterval, type ChartInterval, type ListedInterval } from '../../../../shared/chart-intervals';
import { perpsChartCopy } from './chart-copy';
import { CHART_RANGES, type ChartRange } from './chart-ranges';
import { ChartOf } from './ChartOf';
import { ChartSession } from './ChartSession';
import { intervalName, OwnInterval } from './OwnInterval';
import type { DeskOptions } from './options-state';
import type { ChartView } from './PerpsChart';
import { RdIcon } from './redesign/icons';

type Kept = { ok: true } | { ok: false; code: string };
type Session = Extract<VenueMarket['session'], { known: true }>['value'];

export const ChartFoot = memo(function ChartFoot({
  symbol,
  range,
  picked,
  volume,
  interval,
  served,
  favourites,
  setFavourite,
  setView,
  menus,
  chartOf,
  host,
  session,
  newestMs,
  autoScale,
  setAutoScale,
  still = false,
}: {
  symbol: string;
  range: ChartRange | null;
  picked: ChartInterval;
  volume: boolean;
  interval: ChartInterval;
  served: readonly ListedInterval[];
  favourites: readonly ListedInterval[];
  setFavourite: (interval: ListedInterval, on: boolean) => Promise<Kept>;
  setView: (next: ChartView) => void;
  menus: RefObject<HTMLDivElement | null>;
  chartOf: DeskOptions | undefined;
  host: ChartHost | null;
  session: Session | null;
  newestMs: number;
  autoScale: boolean;
  setAutoScale: (on: boolean) => void;
  /** A chart that takes no press keeps its keys as they are while it changes market. */
  still?: boolean;
}) {
  const { t } = perpsChartCopy.useCopy();
  const autoScaleKey = `${useId()}-autoscale`;
  const [favouriteRefused, setFavouriteRefused] = useState<string | null>(null);
  const desktop = useAppProduct() === 'desktop';
  const [typing, setTyping] = useState(false);
  const intervalKey = useRef<HTMLButtonElement>(null);
  const pick = (id: ChartInterval) => setView({ range: null, picked: id, volume });
  return (
    <div className="chart-footer" data-testid="perps-chart-foot">
      <div
        className="timeframe-row chart-timeframes"
        role="group"
        aria-label={t('Ranges')}
        data-testid="perps-chart-ranges"
        onKeyDown={moveFocusByArrow}
      >
        {CHART_RANGES.map((id) => (
          <Button
            key={id}
            tone="bare"
            className={id === range ? 'tf is-active' : 'tf'}
            aria-label={`${id}, ${t(`Range ${id}`)}`}
            aria-pressed={id === range}
            onClick={() => setView({ range: id, picked, volume })}
          >
            {id}
          </Button>
        ))}
      </div>
      <div className="range-menu">
        <Menu
          align="start"
          label={
            <>
              {range ?? t('Range')}
              <RdIcon name="interval" size={12} />
            </>
          }
          triggerLabel={range ? t('Range menu', { range: t(`Range ${range}`) }) : t('Range menu none')}
          testId="perps-chart-range-menu"
          tone="bare"
          className="interval-btn"
          look={{ list: 'cc-interval-menu', item: 'cc-interval-option' }}
          container={menus}
          items={CHART_RANGES.map((id) => ({
            key: id,
            label: `${id}, ${t(`Range ${id}`)}`,
            chosen: id === range,
            testId: `perps-chart-range-${id}`,
            onSelect: () => setView({ range: id, picked, volume }),
          }))}
        />
      </div>
      <Tooltip>
        <TooltipTrigger
          render={
            <a className="position-pill" href={chartsHref(symbol)} aria-label={t('Full chart')} data-testid="perps-chart-workbench">
              <RdIcon name="expand" size={12} />
            </a>
          }
        />
        <TooltipContent>{t('Full chart')}</TooltipContent>
      </Tooltip>
      <div className="interval">
        <span className="interval-label">{t('Interval')}</span>
        <span className="interval-now" aria-hidden>
          {intervalLabel(interval)}
        </span>
        <Menu
          align="start"
          label={
            <>
              <span className="sr-only">{intervalLabel(interval)}</span>
              <RdIcon name="interval" size={12} />
            </>
          }
          triggerLabel={t('Interval menu', { interval: intervalLabel(interval) })}
          testId="perps-chart-interval"
          tone="bare"
          className="interval-btn"
          look={{ list: 'cc-interval-menu', item: 'cc-interval-option' }}
          container={menus}
          triggerRef={intervalKey}
          items={[
            ...withInterval(served, interval).map((id) => ({
              key: id,
              label: intervalName(t, id),
              chosen: id === interval,
              testId: `perps-chart-interval-${id}`,
              onSelect: () => pick(id),
            })),
            ...(desktop
              ? [{ key: 'own', label: t('Own interval'), testId: 'perps-chart-interval-own', onSelect: () => setTyping(true) }]
              : []),
          ]}
        />
        <OwnInterval open={typing} close={() => setTyping(false)} anchor={intervalKey} pick={pick} />
      </div>
      <div className="interval-favourites">
        {favourites.length > 0 ? (
          <div
            className="timeframe-row"
            role="group"
            aria-label={t('Favourite intervals')}
            data-testid="perps-chart-favourites"
            onKeyDown={moveFocusByArrow}
          >
            {favourites.map((id) => (
              <Button
                key={id}
                tone="bare"
                className={!range && id === interval ? 'tf is-active' : 'tf'}
                aria-label={t(`Interval ${id}`)}
                aria-pressed={!range && id === interval}
                data-testid={`perps-chart-favourite-${id}`}
                onClick={() => setView({ range: null, picked: id, volume })}
              >
                {intervalLabel(id)}
              </Button>
            ))}
          </div>
        ) : null}
        <Menu
          align="start"
          label={<RdIcon name="star" size={12} />}
          triggerLabel={t('Favourites menu')}
          testId="perps-chart-favourites-edit"
          tone="bare"
          className="interval-btn"
          look={{ list: 'cc-interval-menu', item: 'cc-interval-option' }}
          container={menus}
          note={favouriteRefused ? t('Favourites not saved') : t('Favourites note')}
          items={served.map((id) => ({
            key: id,
            label: t(`Interval ${id}`),
            checked: favourites.includes(id),
            testId: `perps-chart-favourite-edit-${id}`,
            onSelect: (on) =>
              void setFavourite(id, on ?? !favourites.includes(id)).then((done) => setFavouriteRefused(done.ok ? null : done.code)),
          }))}
        />
      </div>
      {session && host ? <ChartSession host={host} session={session} newestMs={newestMs} stepMs={intervalMs(interval)} /> : null}
      <div className="footer-spacer" />
      {chartOf ? <ChartOf options={chartOf} container={menus} /> : null}
      <div className="autoscale-cell">
        <Button
          id={autoScaleKey}
          tone="bare"
          className="autoscale"
          title={t('Auto-scale name')}
          disabled={host === null && !still}
          aria-pressed={autoScale}
          data-testid="perps-chart-autoscale"
          onClick={() => {
            host?.chart.applyOptions({ rightPriceScale: { autoScale: true } });
            setAutoScale(true);
          }}
        >
          <RdIcon name="lock" size={14} />
        </Button>
        <label className="autoscale-name" htmlFor={autoScaleKey}>
          {t('Auto-scale')}
        </label>
      </div>
    </div>
  );
});
