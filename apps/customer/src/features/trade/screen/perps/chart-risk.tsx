import { useRef, useState } from 'react';
import { useAppProduct } from '@intafaced/ui/product';
import { useVenueMark, useVenueMarketStates, venueMarketRow, wordInALine, type Decimal } from '../../../../data';
import { chartValue } from '../../../../shared/chart-value';
import { pricePane, type CrosshairPoint } from '../../../../shared/chart-overlay';
import { useChartPart } from '../../../../shared/chart-part';
import { lastRisk, type RiskAmount } from '../../../../shared/last-risk';
import { displayAmount, parseAmount } from '../../../../shared/money';
import { useEventListener } from '../../../../shared/outside';
import { openSearch, type TextSpan } from '../../../../shared/search-entry';
import type { VenueMarket } from '../../venue-api';
import type { ChartHost } from '../../../charts';
import { venuePriceAt } from '../futures/chart-price';
import { perpsChartCopy } from './chart-copy';
import { keyActionOf, keysBlocked, useBoundKeys } from './desk-keys';

const KEY_STEP_PX = 8;

export function riskLine({
  stop,
  mark,
  word,
  risk,
}: {
  stop: string;
  mark: string;
  word: string;
  risk: RiskAmount | null;
}): { text: string; picked: TextSpan } | null {
  const [at, now] = [parseAmount(stop), parseAmount(mark)];
  if (at === now) return null;
  const start = `${at < now ? 'long' : 'short'} ${word} risk ${risk?.in === 'dollars' ? '$' : ''}`;
  const amount = risk === null ? '' : risk.in === 'dollars' ? displayAmount(risk.amount) : risk.percent;
  const rest = `${risk?.in === 'share' ? '%' : ''} stop ${displayAmount(stop)}`;
  return { text: start + amount + rest, picked: { from: start.length, to: start.length + amount.length } };
}

interface ChartRiskProps {
  host: ChartHost | null;
  market: VenueMarket;
  last: Decimal | undefined;
}

export function ChartRisk({ host, market, last }: ChartRiskProps) {
  const desktop = useAppProduct() === 'desktop';
  return desktop && host && market.kind === 'perpetual' ? <OnChart host={host} market={market} last={last} /> : null;
}

interface Listening {
  host: ChartHost;
  follow: (param: CrosshairPoint) => void;
}

function OnChart({ host, market, last }: ChartRiskProps & { host: ChartHost }) {
  const { t } = perpsChartCopy.useCopy();
  const bound = useBoundKeys();
  const mark = useVenueMark(market.symbol, market.mark.known ? market.mark.value : (last ?? null));
  const states = useVenueMarketStates();
  const crosshairAt = useRef<number | null>(null);
  const keyedTo = useRef<number | null>(null);
  const [said, setSaid] = useState('');
  const plot = host.element;
  const priceAt = (y: number | null) => (y === null ? null : venuePriceAt(host.main.coordinateToPrice(y), market));

  useChartPart<ChartHost, Listening>(host, market.symbol, {
    draw: (now, before) => {
      if (before) before.host.chart.unsubscribeCrosshairMove(before.follow);
      if (!now) return null;
      const follow = ({ point, paneIndex }: CrosshairPoint) => {
        const pane = pricePane(now).index;
        crosshairAt.current = point && (paneIndex ?? pane) === pane ? point.y : null;
      };
      now.chart.subscribeCrosshairMove(follow);
      return { host: now, follow };
    },
    erase: ({ host: had, follow }) => had.chart.unsubscribeCrosshairMove(follow),
  });

  const pointed = () => {
    const under = document.querySelector('.chart-body:hover');
    return under ? under.contains(plot) : document.activeElement === plot;
  };
  useEventListener<KeyboardEvent>(typeof window === 'undefined' ? null : window, 'keydown', (event) => {
    if (event.code !== 'KeyR' || event.shiftKey || event.altKey || event.repeat) return;
    if (keysBlocked(event, document) || keyActionOf(event, bound) || !pointed()) return;
    const stop = priceAt(keyedTo.current ?? crosshairAt.current);
    if (!stop || !mark) return setSaid(t('Pick a stop price'));
    const all = states.status === 'ready' ? states.data.value.markets.map(venueMarketRow) : [];
    const word = wordInALine({ symbol: market.symbol, base: market.baseAsset }, all);
    const line = riskLine({ stop, mark, word, risk: lastRisk() });
    if (line && openSearch(line.text, line.picked)) event.preventDefault();
  });
  useEventListener<KeyboardEvent>(plot, 'keydown', (event) => {
    const step = { ArrowUp: -KEY_STEP_PX, ArrowDown: KEY_STEP_PX }[event.key];
    if (!step || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
    const from = keyedTo.current ?? crosshairAt.current ?? (mark ? host.main.priceToCoordinate(chartValue(mark)) : null);
    const time = host.chart.timeScale().getVisibleRange()?.to;
    if (from === null || time === undefined) return;
    event.preventDefault();
    const y = Math.min(Math.max(from + step, 0), pricePane(host).height);
    const price = priceAt(y);
    if (!price) return;
    keyedTo.current = y;
    host.chart.setCrosshairPosition(chartValue(price), time, host.main);
    setSaid(t('Stop price at', { price: displayAmount(price) }));
  });
  useEventListener(plot, 'blur', () => {
    if (keyedTo.current !== null) host.chart.clearCrosshairPosition();
    keyedTo.current = null;
    setSaid('');
  });
  useEventListener(plot, 'pointermove', () => {
    keyedTo.current = null;
  });

  return (
    <span className="sr-only" role="status">
      {said}
    </span>
  );
}
