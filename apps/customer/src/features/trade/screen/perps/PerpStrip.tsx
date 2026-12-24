import { memo, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { Menu } from '@intafaced/ui/lit';
import {
  UNKNOWN,
  direction,
  fmtAmount,
  fmtPct,
  fmtPrice,
  deskPrices,
  moveSince,
  onDesk,
  useAtVenueMark,
  useMarksOldSince,
  useVenueMark,
  useVenueTickers,
  venueTickerRow,
} from '../../../../data';
import { useRunning } from '../../../../shared/running';
import type { VenueMarket } from '../../venue-api';
import { usePublicState } from '../../venue/public-figures';
import { countdown } from '../futures/ContractStrip';
import { intervalText } from '../futures/venue-funding-logic';
import { percentOf } from '../futures/venue-risk-logic';
import { missingOf } from './asset-figures';
import { LiveMark } from './live-price';
import { majorsFirst } from './markets-logic';
import { perpStripCopy } from './strip-copy';
import { useSinceClose } from '../../../../shared/since-close';
import { clockTime } from '../../../../shared/time';
import { usePreferences } from '../../../../shared/preferences';
import { useSummit } from '../summit/summit-context';
import './PerpStrip.css';
import { deskName } from '../../venue/desk-name';

interface StripProps {
  market: VenueMarket;
  perps: readonly VenueMarket[];
  choose: (symbol: string) => void;
  layer: React.RefObject<HTMLElement | null>;
}

export function PerpStrip(props: StripProps) {
  return useSummit() ? <FiguresStrip {...props} /> : <PhoneStrip {...props} />;
}

const MarketMenu = memo(function MarketMenu({ market, perps, choose, layer }: StripProps) {
  const { t } = perpStripCopy.useCopy();
  return (
    <Menu
      tone="bare"
      size="sm"
      align="start"
      className="pd-strip-markets"
      testId="perps-strip-markets"
      container={layer}
      look={{ list: 'cc-interval-menu', item: 'cc-interval-option' }}
      triggerLabel={t('Change market', { symbol: deskName(market.symbol) })}
      label={
        <>
          <strong data-testid="perps-strip-symbol">{deskName(market.symbol)}</strong>
          <ChevronDown aria-hidden="true" />
        </>
      }
      items={() =>
        majorsFirst(perps).map((one) => ({
          key: one.symbol,
          label: deskName(one.symbol),
          hint: (
            <LiveMark symbol={one.symbol} read={one.mark.known ? one.mark.value : null}>
              {(price) => (price === null ? UNKNOWN : fmtPrice(price, one.tickSize))}
            </LiveMark>
          ),
          chosen: one.symbol === market.symbol,
          onSelect: () => choose(one.symbol),
        }))
      }
    />
  );
});

const FundingCountdown = memo(function FundingCountdown({
  at,
  timeZone,
  copyKey,
}: {
  at: string;
  timeZone: Parameters<typeof clockTime>[1];
  copyKey: 'Remaining' | 'Next in';
}) {
  const { t } = perpStripCopy.useCopy();
  const ref = useRef<HTMLTimeElement>(null);
  const format = (now: number) => {
    const left = countdown(at, now);
    return left === null ? clockTime(at, timeZone) : t(copyKey, { time: left });
  };
  const latestT = useRef(t);
  latestT.current = t;
  const runner = useMemo(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const sync = () => {
      const el = ref.current;
      if (!el) return;
      const left = countdown(at, Date.now());
      const next = left === null ? clockTime(at, timeZone) : latestT.current(copyKey, { time: left });
      const first = el.firstChild;
      if (first && first.nodeType === 3 && el.childNodes.length === 1) {
        if (first.nodeValue !== next) first.nodeValue = next;
      } else if (el.textContent !== next) {
        el.textContent = next;
      }
    };
    return {
      start: () => {
        sync();
        timer = setInterval(sync, 1_000);
      },
      stop: () => {
        clearInterval(timer);
        timer = undefined;
      },
    };
  }, [at, timeZone, copyKey]);
  useRunning(runner);
  return (
    <time ref={ref} dateTime={at}>
      {format(Date.now())}
    </time>
  );
});

interface StripFigure {
  key: string;
  name: string;
  text: ReactNode;
  value?: string;
  sign?: string;
}

function FiguresStrip(props: StripProps) {
  const { market } = props;
  const [had, setHad] = useState(false);
  const { timeZone } = usePreferences();
  const { t } = perpStripCopy.useCopy();
  const read = useVenueTickers({ withMarks: false });
  const row = read.status === 'ready' ? read.data.value[market.symbol] : undefined;
  const day = row && onDesk(venueTickerRow(row));
  const since = useSinceClose()(day?.sinceClose?.at);
  const funding = market.funding.known ? market.funding.value : null;
  const told = usePublicState(market.symbol);
  const mark = useVenueMark(market.symbol, market.mark.known ? market.mark.value : (day?.mark ?? null));
  const oldSince = useMarksOldSince();
  const change = moveSince(day?.open24h, mark)?.changePct ?? day?.changePct24h ?? null;
  const interest = market.openInterest?.known ? market.openInterest.value.size : null;
  const price = (value: string) => fmtPrice(value, market.tickSize);
  const compact = (value: string, asset: string) => `${fmtAmount(value, { places: 2, compact: true })} ${asset}`;
  const figures: StripFigure[] = [];
  const add = (key: string, name: string, value: string | null | undefined, text: (value: string) => ReactNode, sign?: string) => {
    if (value !== null && value !== undefined) figures.push({ key, name, value, text: text(value), sign });
  };
  add('mark', oldSince === null ? t('Mark') : t('Mark at', { time: clockTime(oldSince, timeZone, { seconds: true }) }), mark, price);
  add('change', since?.short ?? t('Change'), change, (value) => fmtPct(value), direction(change) ?? undefined);
  add('high', t('High'), day?.high24h, price);
  add('low', t('Low'), day?.low24h, price);
  add('volume', t('Volume'), day?.quoteVolume24h, (value) => compact(value, market.quoteAsset));
  add('open-interest', t('Open interest'), interest, (value) => compact(value, deskName(market.baseAsset)));
  if (interest === null) add('open-interest', t('Open interest'), told?.openInterest, (value) => compact(value, market.quoteAsset));
  if (!funding) add('funding', t('Funding'), told?.funding1h, (rate) => t('Rate', { percent: percentOf(rate), every: '1h' }));
  if (funding) {
    add('funding', t('Funding'), funding.rate, (rate) =>
      t('Rate', { percent: percentOf(rate), every: intervalText(funding.intervalSeconds) }),
    );
    add('next-funding', t('Next funding'), funding.nextFundingAt, (at) => (
      <FundingCountdown at={at} timeZone={timeZone} copyKey="Remaining" />
    ));
  }
  if (figures.length > 0 && !had) setHad(true);
  if (figures.length === 0 && (read.status === 'ready' || (read.status !== 'loading' && !had))) return null;
  return (
    <section className="pd-figures-strip" aria-label={t('Strip', { symbol: deskName(market.symbol) })} data-testid="perps-strip">
      <MarketMenu {...props} />
      <dl>
        {figures.map((one) => (
          <div key={one.key} data-figure={one.key}>
            <dt>{one.name}</dt>
            <dd className="lt-num" data-testid={`perps-strip-${one.key}`} data-value={one.value} data-sign={one.sign}>
              {one.text}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function PhoneStrip({ market, perps, choose, layer }: StripProps) {
  const { timeZone } = usePreferences();
  const { t } = perpStripCopy.useCopy();
  const read = useVenueTickers({ withMarks: false });
  const tickers = useMemo(() => deskPrices(read), [read]);
  const ticker = useAtVenueMark(tickers.status === 'ready' ? tickers.data[market.symbol] : undefined);
  const change = ticker?.changePct24h ?? null;
  const since = useSinceClose()(ticker?.sinceClose?.at);
  const mark = useVenueMark(market.symbol, market.mark.known ? market.mark.value : null);
  const funding = market.funding.known ? market.funding.value : null;
  const told = usePublicState(market.symbol);
  return (
    <section
      className="lt-stack-tight lt-tight"
      aria-label={t('Strip', { symbol: deskName(market.symbol) })}
      data-testid="perps-phone-strip"
    >
      <span className="lt-row">
        <MarketMenu market={market} perps={perps} choose={choose} layer={layer} />
        <span className="lt-label">{t('Mark')}</span>
        <span
          className="lt-num"
          data-testid="perps-strip-mark"
          data-value={mark ?? undefined}
          title={mark === null ? t('Not published') : undefined}
        >
          {mark === null ? UNKNOWN : fmtPrice(mark, market.tickSize)}
        </span>
        <span
          className="lt-num"
          data-testid="perps-strip-change"
          data-sign={direction(change) ?? undefined}
          title={change === null ? `${t('Change')}: ${t(`Change ${missingOf(tickers.status)}`)}` : (since?.full ?? t('Change'))}
        >
          {change === null ? UNKNOWN : fmtPct(change)}
        </span>
        {since ? <span className="lt-label">{since.short}</span> : null}
      </span>
      <span className="lt-row">
        <span className="lt-label">{t('Funding')}</span>
        <span className="lt-num" data-testid="perps-strip-funding" data-rate={funding?.rate ?? told?.funding1h ?? undefined}>
          {funding ? (
            <>
              {t('Rate', { percent: percentOf(funding.rate), every: intervalText(funding.intervalSeconds) })}{' '}
              <FundingCountdown at={funding.nextFundingAt} timeZone={timeZone} copyKey="Next in" />
            </>
          ) : told?.funding1h ? (
            t('Rate', { percent: percentOf(told.funding1h), every: '1h' })
          ) : (
            t(!market.funding.known && market.funding.unread ? 'Funding unread' : 'Not published')
          )}
        </span>
      </span>
    </section>
  );
}
