import { useContext, useState, type ReactNode } from 'react';
import { useKeptDay } from '../../../../../data/venue-day';
import { placeOfDeskChart, usePreviewedMarket } from '../../../../../shared/desk-preview';
import { useTimeout } from '../../../../../shared/outside';
import { ONLY_WHAT_IS_KNOWN, VenueReadContext } from '../../../venue/shared-read';
import type { VenueCandle, VenueMarket } from '../../../venue-api';
import type { ChartPreviewed } from '../PerpsChart';
import './chart-preview.css';

/** A key held down passes a market every 30 to 40 ms, so only the one a person stops at is asked for. */
const RESTS_MS = 110;
/** A market whose last day is already drawn has something to look at, so its candles wait until a person looks: a walk down the list asks for none. */
const LOOKS_MS = 450;
/** The book, the trades and what is compared come once a person stays. */
const STAYS_MS = 700;
/** The venue weighs one chart at 24 of the 1,200 a minute that everyone shares, so a fast walk down the list may open this many at once and one more every few seconds. */
const CHARTS_AT_ONCE = 10;
const ONE_MORE_MS = 3_000;

function useAllowance(): { waitMs: () => number; take: () => void } {
  const [held] = useState(() => {
    let left = CHARTS_AT_ONCE;
    let at = Date.now();
    const refill = () => {
      const now = Date.now();
      const more = Math.floor((now - at) / ONE_MORE_MS);
      left = Math.min(CHARTS_AT_ONCE, left + more);
      at = left === CHARTS_AT_ONCE ? now : at + more * ONE_MORE_MS;
      return now;
    };
    return {
      waitMs: () => {
        const now = refill();
        return left > 0 ? 0 : at + ONE_MORE_MS - now;
      },
      take: () => {
        refill();
        left -= 1;
      },
    };
  });
  return held;
}

/** How long a person has been on the market that is previewed. */
function useRest(symbol: string | null, drawn: boolean): ChartPreviewed['rest'] {
  const allowance = useAllowance();
  const begin = () => ({
    symbol,
    rest: 'passing' as ChartPreviewed['rest'],
    ms: symbol === null ? null : Math.max(drawn ? LOOKS_MS : RESTS_MS, allowance.waitMs()),
  });
  const [held, setHeld] = useState(begin);
  let now = held;
  if (held.symbol !== symbol) setHeld((now = begin()));
  useTimeout(
    () => {
      if (now.rest === 'passing') allowance.take();
      setHeld({ ...now, rest: now.rest === 'passing' ? 'resting' : 'staying', ms: now.rest === 'passing' ? STAYS_MS : null });
    },
    now.ms,
    now,
  );
  return now.rest;
}

/**
 * The market a person steps to in ⌘K, on the desk's own chart. The chart they had stays as it is underneath, with its view,
 * its older candles and its drawings, so leaving is only taking this one away. It is a chart to look at: it takes no press.
 */
export function ChartPreview({
  market: standing,
  markets,
  draw,
}: {
  market: VenueMarket;
  markets: readonly VenueMarket[];
  draw: (market: VenueMarket, preview: ChartPreviewed, day: readonly VenueCandle[] | null) => ReactNode;
}) {
  const asked = usePreviewedMarket();
  const market = asked === null || asked === standing.symbol ? null : (markets.find((one) => one.symbol === asked) ?? null);
  const day = useKeptDay(asked !== null, market?.symbol ?? null);
  const rest = useRest(market?.symbol ?? null, day !== null);
  const read = useContext(VenueReadContext);
  return (
    <div ref={placeOfDeskChart} className="pd-chart-preview" data-rest={market ? rest : undefined} inert>
      {market ? (
        <VenueReadContext.Provider value={rest === 'passing' ? ONLY_WHAT_IS_KNOWN : read}>
          {draw(market, { rest }, day)}
        </VenueReadContext.Provider>
      ) : null}
    </div>
  );
}
