import { memo, type RefObject } from 'react';
import { Button, Menu, Tooltip, TooltipContent, TooltipTrigger, type MenuItemSpec } from '@intafaced/ui/lit';
import { displayAmount } from '../../../../shared/money';
import { direction, fmtPct } from '../../../../data';
import { StatusChip } from '../../../charts';
import { withInterval, type ChartInterval, type ListedInterval } from '../../../../shared/chart-intervals';
import { useSinceClose } from '../../../../shared/since-close';
import { PracticeMark } from '../../../../shared/PracticeMark';
import { intervalName } from './OwnInterval';
import { intervalLabel } from '../desk/VenueMarketData';
import type { ChartLayers } from '../futures/VenueFuturesDesk';
import { perpsChartCopy } from './chart-copy';
import { ChartSearch } from './ChartSearch';
import { perpsCopy } from './copy';
import type { DeskChartMenu } from './DeskChartTools';
import type { useDeskDataStatus } from './desk-data-status';
import { DeskIcon } from './desk-icons';
import { PRICE_BASES } from './desk-price-source';
import { LinkKey, PanelGrip, usePanelItems, type PanelHead } from './Panel';
import { LastPrice, type NewestTrade } from './PerpsChartLive';
import { RdIcon, RdTriangle } from './redesign/icons';
import type { LeftOut } from './small-chart';
import { deskName } from '../../venue/desk-name';

type Basis = (typeof PRICE_BASES)[number];

const signed = (v: string) => `${v.startsWith('-') ? '−' : '+'}${displayAmount(v.replace(/^-/, ''))}`;

export const ChartHead = memo(function ChartHead({
  head,
  name,
  symbol,
  interval,
  dayDiff,
  dayPct,
  closedAt,
  lastOtherwise,
  onNewestTrade,
  status,
  menuId,
  menuOpen,
  menuKeys,
  panelMenu,
  leftOut,
  intervals,
  pickInterval,
  menus,
  pressMenu,
  bookId,
  bookOpen,
  openBook,
  basis,
  pickBasis,
  replaying,
  newsOpen,
  openNews,
  openDate,
  openReplay,
  alertItems,
  previewed = false,
}: {
  head: PanelHead;
  name: string;
  symbol: string;
  interval: ChartInterval;
  dayDiff: string | null;
  dayPct: string | null;
  /** The close a stock's change counts from, where it isn't 24 hours. */
  closedAt: string | undefined;
  lastOtherwise: string | undefined;
  onNewestTrade: (newest: NewestTrade) => void;
  status: ReturnType<typeof useDeskDataStatus>['status'];
  menuId: string;
  menuOpen: DeskChartMenu | null;
  menuKeys: RefObject<Partial<Record<DeskChartMenu, HTMLButtonElement | null>>>;
  panelMenu: RefObject<HTMLButtonElement | null>;
  leftOut: LeftOut;
  intervals: readonly ListedInterval[];
  pickInterval: (interval: ChartInterval) => void;
  menus: RefObject<HTMLDivElement | null>;
  pressMenu: (id: DeskChartMenu, key: HTMLButtonElement) => void;
  bookId: string;
  bookOpen: boolean;
  openBook: (open: boolean) => void;
  basis: Basis;
  pickBasis: (basis: Basis) => void;
  replaying: boolean;
  newsOpen: boolean;
  openNews: (open: boolean) => void;
  openDate: (open: boolean) => void;
  openReplay: (open: boolean) => void;
  alertItems: readonly MenuItemSpec[];
  /** A market that is only looked at says so where the chart's state stands. */
  previewed?: boolean;
}) {
  const p = perpsCopy.useCopy().t;
  const { t } = perpsChartCopy.useCopy();
  const panelItems = usePanelItems(head);
  const since = useSinceClose()(closedAt);
  const onMark = basis === 'mark';
  const change =
    dayDiff === null && dayPct === null ? null : { diff: dayDiff, pct: dayPct, direction: direction(dayPct ?? dayDiff) ?? 'flat' };
  const tools = [
    { id: 'drawings', label: t('Drawing tools'), icon: 'drawing' },
    { id: 'studies', label: t('Indicators'), icon: 'indicators' },
    { id: 'compare', label: t('Comparisons'), icon: 'compare' },
  ] as const;
  const toolItems = tools.map(({ id, label }) => ({
    key: id,
    label,
    testId: `perps-chart-menu-${id}`,
    onSelect: () => {
      if (panelMenu.current) pressMenu(id, panelMenu.current);
    },
  }));
  const intervalItems = withInterval(intervals, interval).map((id) => ({
    key: `interval-${id}`,
    label: intervalName(t, id),
    chosen: id === interval,
    testId: `perps-chart-menu-interval-${id}`,
    onSelect: () => pickInterval(id),
  }));
  const toolKeys = tools.map(({ id, label, icon }) => (
    <Button
      key={id}
      tone="bare"
      className="icon-btn chart-tool"
      aria-label={label}
      title={label}
      aria-expanded={menuOpen === id}
      aria-controls={`${menuId}-${id}`}
      aria-haspopup="dialog"
      data-lo-active={menuOpen === id}
      data-testid={`perps-chart-${id}`}
      ref={(el) => {
        menuKeys.current[id] = el;
      }}
      onClick={(event) => pressMenu(id, event.currentTarget)}
    >
      <RdIcon name={icon} />
    </Button>
  ));
  return (
    <header className="chart-header pd-panel-head" data-toasts-below="">
      <PanelGrip head={head} name={name} />
      <LinkKey head={head} className="pd-link color-chip" />
      <span className="pd-head-cell pd-head-search">
        <ChartSearch head={head} />
      </span>
      <LastPrice symbol={symbol} otherwise={lastOtherwise} onNewest={onNewestTrade} />
      <span className="chart-figures">
        <span className="chart-head-interval" data-testid="perps-chart-head-interval">
          {intervalLabel(interval)}
        </span>
        {change ? (
          <Tooltip>
            <TooltipTrigger render={<span className="chart-change" data-direction={change.direction} data-testid="perps-chart-change" />}>
              {change.direction === 'flat' ? null : <RdTriangle />}
              <span>
                {change.diff === null || (leftOut.amount && change.pct !== null)
                  ? fmtPct(change.pct)
                  : change.pct === null
                    ? t('Change no pct', { diff: signed(change.diff) })
                    : t('Change', { diff: signed(change.diff), pct: fmtPct(change.pct) })}
              </span>{' '}
              <span className="chart-since">{since?.short ?? t('Day window')}</span>
            </TooltipTrigger>
            <TooltipContent>{since?.full ?? t('Change name')}</TooltipContent>
          </Tooltip>
        ) : null}
        {previewed ? (
          <span className="cw-status chart-previewed" data-testid="perps-chart-previewed">
            {t('Preview')}
          </span>
        ) : (
          <StatusChip status={status} />
        )}
      </span>

      <span className="pd-panel-name chart-grip" data-grip={head.grip ? '' : undefined} {...head.grip}>
        <span className="sr-only">{name}</span>
      </span>
      <div className="chart-tools">
        {toolKeys}
        <Button
          tone="bare"
          className="icon-btn chart-tool"
          aria-label={t(bookOpen ? 'Hide book' : 'Show book')}
          title={t(bookOpen ? 'Hide book' : 'Show book')}
          aria-expanded={bookOpen}
          aria-controls={bookId}
          data-testid="venue-book-tape-toggle"
          onClick={() => openBook(!bookOpen)}
        >
          <RdIcon name="book" />
        </Button>
        <Menu
          align="end"
          triggerRef={panelMenu}
          triggerLabel={p('Panel menu')}
          label={<DeskIcon name="kebab" />}
          tone="bare"
          className="icon-btn chart-tool"
          container={menus}
          items={() => [
            ...(leftOut.tools ? toolItems : []),
            ...intervalItems,
            {
              key: 'go-to-date',
              label: onMark ? t('Go to date on last') : replaying ? t('Go to date in replay') : t('Go to date'),
              disabled: onMark || replaying,
              testId: 'perps-chart-go-to-date',
              onSelect: () => openDate(true),
            },
            {
              key: 'bar-replay',
              label: t('Bar replay'),
              testId: 'perps-chart-bar-replay',
              onSelect: () => openReplay(true),
            },
            {
              key: 'news',
              label: newsOpen ? t('Hide news') : t('News'),
              testId: 'perps-chart-news',
              onSelect: () => openNews(!newsOpen),
            },
            ...PRICE_BASES.map((one) => ({
              key: `source-${one}`,
              label: t(`Source ${one}`),
              chosen: basis === one,
              testId: `perps-chart-source-${one}`,
              onSelect: () => pickBasis(one),
            })),
            ...alertItems,
            ...panelItems,
          ]}
        />
      </div>
    </header>
  );
});

export const OrderBar = memo(function OrderBar({
  symbol,
  spot,
  stop,
  position,
  toTicket,
  readoutAt,
}: {
  symbol: string;
  spot: boolean;
  stop: string | null;
  position: string;
  toTicket: ChartLayers['toTicket'];
  readoutAt: (el: HTMLDivElement | null) => void;
}) {
  const { t } = perpsChartCopy.useCopy();
  return (
    <div className="order-bar" data-toasts-below="">
      <Button
        tone="bare"
        className="buy-btn"
        aria-label={t(spot ? 'Chart buy' : 'Chart long', { symbol: deskName(symbol) })}
        data-testid="perps-chart-long"
        disabled={stop !== null}
        title={stop ?? undefined}
        onClick={() => toTicket('buy')}
      >
        {t(spot ? 'Buy' : 'Long')}
      </Button>
      <Button
        tone="bare"
        className="short-btn"
        aria-label={t(spot ? 'Chart sell' : 'Chart short', { symbol: deskName(symbol) })}
        data-testid="perps-chart-short"
        disabled={stop !== null}
        title={stop ?? undefined}
        onClick={() => toTicket('sell')}
      >
        {t(spot ? 'Sell' : 'Short')}
      </Button>
      {spot ? null : (
        <Tooltip>
          <TooltipTrigger
            render={
              <span className="position-pill" role="img" aria-label={position} data-testid="perps-chart-position">
                <RdIcon name="info" size={12} />
              </span>
            }
          />
          <TooltipContent>{position}</TooltipContent>
        </Tooltip>
      )}
      <PracticeMark />
      <div className="ohlc" ref={readoutAt} />
    </div>
  );
});
