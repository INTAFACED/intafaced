/**
 * Mobile one-decision ticket & review panel for Phone size (< 600px).
 * Styled in ui/phone Night liquid glass (`press.css` + `primary.css`, no white plates),
 * uses 16px inputs so iOS never auto-zooms, exact decimal math, and one review before running.
 */
import { useEffect, useRef, useState } from 'react';
import { plainly } from '../../base/command/number-read.ts';
import { add, cmp, div, isDec, mul, toStep } from '../../base/dec';
import type { ReplayDecision, ReplayScenarioPublic } from '../../plug/replay';
import { coinOf, px, quantity, usd } from './format';
import { liquidationFirst, replayStep, suggestedStop } from './prices';

type Tab = 'stop' | 'close' | 'margin' | 'flip';

export function MobileTicket({
  scenario,
  selectedSymbol,
  running,
  onSelectSymbol,
  onRun,
}: {
  readonly scenario: ReplayScenarioPublic;
  readonly selectedSymbol: string;
  readonly running: boolean;
  readonly onSelectSymbol?: (symbol: string) => void;
  readonly onRun: (decision: ReplayDecision) => void;
}) {
  const pos = scenario.positions.find((p) => p.symbol === selectedSymbol) ?? null;
  const market = scenario.markets.find((m) => m.symbol === selectedSymbol) ?? scenario.markets[0];
  const [tab, setTab] = useState<Tab>('stop');
  const [stopText, setStopText] = useState(() => (pos && market ? suggestedStop(pos, market) : ''));
  const [closeShare, setCloseShare] = useState<'0.5' | '1' | 'all'>('1');
  const [marginText, setMarginText] = useState(() =>
    cmp(scenario.free, '800') >= 0 ? '800' : toStep(div(scenario.free, '2', 'floor'), '1', 'floor'),
  );
  const [openSide, setOpenSide] = useState<'long' | 'short'>('short');
  const [openUsd, setOpenUsd] = useState(() =>
    cmp(scenario.free, '500') >= 0 ? '2000' : toStep(mul(scenario.free, '2', 'floor'), '1', 'floor'),
  );
  const [reviewing, setReviewing] = useState<{
    readonly decision: ReplayDecision;
    readonly summary: string;
    readonly detail: string;
  } | null>(null);
  const [error, setError] = useState('');

  const review = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (reviewing) review.current?.scrollIntoView?.({ block: 'nearest' });
  }, [reviewing]);

  if (!market) {
    return <p className="dim">No market data available at the start of these ten minutes.</p>;
  }

  if (!pos) {
    const coin = coinOf(market.symbol);
    const firstPos = scenario.positions[0] ?? null;
    const lev = Math.min(10, market.maxLeverage);
    const reviewHedge = () => {
      setError('');
      const cleaned = plainly(openUsd.replace(/[$\s]/g, ''));
      if (!isDec(cleaned) || cmp(cleaned, '10') < 0) {
        setError('Enter an order value of at least $10.');
        return;
      }
      const quote = openSide === 'long' ? market.ask : market.bid;
      if (cmp(quote, '0') <= 0 || cmp(market.lotSize, '0') <= 0) {
        setError('The quote or order size step is unavailable.');
        return;
      }
      const sz = toStep(div(cleaned, quote, 'floor'), market.lotSize, 'floor');
      if (cmp(sz, '0') <= 0) {
        setError('Size is smaller than this market’s step.');
        return;
      }
      const notional = mul(sz, quote, 'ceil');
      if (cmp(notional, '10') < 0) {
        setError('Increase the amount so the order is worth $10 after rounding to the size step.');
        return;
      }
      const fee = div(
        mul(notional, add(market.takerFeeBps ?? scenario.takerFeeBps, market.platformFeeBps ?? '0'), 'ceil'),
        '10000',
        'ceil',
      );
      const needed = add(div(notional, String(lev), 'ceil'), fee);
      if (cmp(needed, scenario.free) > 0) {
        setError(`Needs ${usd(needed)} free cash (margin + fee); ${usd(scenario.free)} is free at this minute.`);
        return;
      }
      setReviewing({
        decision: {
          kind: 'open',
          symbol: market.symbol,
          side: openSide,
          size: sz,
          orderType: 'market',
          price: null,
          leverage: lev,
          stopPrice: null,
          targetPrice: null,
          reduceOnly: false,
        },
        summary: `${openSide === 'long' ? 'Long' : 'Short'} ${quantity(sz)} ${coin} at market`,
        detail: `Opens a ${usd(notional)} ${coin} position at the simulated ${openSide === 'long' ? 'ask' : 'bid'} of ${px(quote, market.tickSize)} while the other version does nothing.`,
      });
    };
    return (
      <div className="rp-mobile-ticket">
        {!reviewing ? (
          <div className="rp-m-body">
            <p className="rp-m-note">
              No open {coin} position at this minute. Open a {coin} hedge here
              {firstPos && onSelectSymbol ? ` or switch back to ${coinOf(firstPos.symbol)}.` : '.'}
            </p>
            <div className="rp-m-seg picks">
              <button type="button" aria-pressed={openSide === 'long'} onClick={() => setOpenSide('long')}>
                Long {coin}
              </button>
              <button type="button" aria-pressed={openSide === 'short'} onClick={() => setOpenSide('short')}>
                Short {coin}
              </button>
            </div>
            <label className="rp-m-field">
              <span>Order value in dollars (free cash: {usd(scenario.free)})</span>
              <input
                type="text"
                inputMode="decimal"
                data-open=""
                value={openUsd}
                onChange={(e) => setOpenUsd(e.target.value)}
                placeholder="Order value"
              />
            </label>
            {error ? (
              <p className="down rp-m-err" role="alert">
                {error}
              </p>
            ) : null}
            <div className="rp-m-actions">
              {firstPos && onSelectSymbol ? (
                <button type="button" className="press quiet" onClick={() => onSelectSymbol(firstPos.symbol)}>
                  Back to {coinOf(firstPos.symbol)}
                </button>
              ) : null}
              <button type="button" className="press" disabled={running} onClick={reviewHedge}>
                Review decision
              </button>
            </div>
          </div>
        ) : (
          <div ref={review} className="rp-m-review" role="region" aria-label="Review your decision">
            <div className="dim rp-m-kicker">Simulation · Account untouched</div>
            <div className="rp-m-rev-title">{reviewing.summary}</div>
            <p className="rp-m-note">
              {reviewing.detail} Simulated fills assume unlimited depth at the bid or ask. Actual slippage is unknown.
            </p>
            <div className="rp-m-actions">
              <button type="button" className="press quiet" disabled={running} onClick={() => setReviewing(null)}>
                Back
              </button>
              <button type="button" className="press" disabled={running} onClick={() => onRun(reviewing.decision)}>
                {running ? 'Running…' : 'Run both futures'}
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  const coin = coinOf(pos.symbol);
  const isIso = pos.marginMode === 'isolated';
  const closeSide: 'buy' | 'sell' = pos.side === 'long' ? 'sell' : 'buy';
  const existingStops = scenario.orders.filter(
    (o) => o.symbol === pos.symbol && o.kind === 'stop' && o.reduceOnly && o.side === closeSide && o.triggerPrice !== null,
  );
  const existingStop = existingStops[0] ?? null;
  const multiStops = existingStops.length > 1;
  const stopMayBeMissing = scenario.ordersWhole !== true && (scenario.source === 'address' || scenario.source === 'borrowed');

  function reviewRemoveStop() {
    if (!pos || !market || !existingStop?.triggerPrice) return;
    setError('');
    setReviewing({
      decision: {
        kind: 'protect',
        symbol: pos.symbol,
        stopAction: 'none',
        stopPrice: null,
        targetAction: 'keep',
        targetPrice: null,
      },
      summary: multiStops
        ? `Remove all ${existingStops.length} ${coin} stops`
        : `Remove ${coin} stop at ${px(existingStop.triggerPrice, market.tickSize)}`,
      detail: multiStops
        ? `Removes all ${existingStops.length} standing stops on your ${quantity(pos.size)} ${coin} ${pos.side} while the other version keeps them.`
        : `Removes the standing ${px(existingStop.triggerPrice, market.tickSize)} stop on your ${quantity(pos.size)} ${coin} ${pos.side} while the other version keeps it.`,
    });
  }

  function openReview() {
    setError('');
    if (!pos || !market) return;
    if (tab === 'stop') {
      const cleaned = plainly(stopText.replace(/[$\s]/g, ''));
      if (!isDec(cleaned) || cmp(cleaned, '0') <= 0) {
        setError('Enter a valid stop price.');
        return;
      }
      const step = replayStep(market, cleaned);
      const accepted = toStep(cleaned, step, pos.side === 'long' ? 'ceil' : 'floor');
      if (cmp(accepted, cleaned) !== 0) {
        setStopText(accepted);
        setError(`The nearest valid price toward the mark is ${px(accepted, step)}. Review that price or edit it.`);
        return;
      }
      if (liquidationFirst(pos, cleaned)) {
        setError('Liquidation would come first. Move the stop closer to the mark.');
        return;
      }
      const wrongSide = pos.side === 'long' ? cmp(cleaned, market.markPrice) >= 0 : cmp(cleaned, market.markPrice) <= 0;
      if (wrongSide) {
        setError(
          pos.side === 'long'
            ? `Stop must be below ${px(market.markPrice, market.tickSize)}.`
            : `Stop must be above ${px(market.markPrice, market.tickSize)}.`,
        );
        return;
      }
      const verb = existingStop?.triggerPrice ? 'Move' : 'Set';
      const prep = existingStop?.triggerPrice ? 'to' : 'at';
      setReviewing({
        decision: {
          kind: 'protect',
          symbol: pos.symbol,
          stopAction: 'set',
          stopPrice: accepted,
          targetAction: 'keep',
          targetPrice: null,
        },
        summary: multiStops
          ? `Replace ${existingStops.length} ${coin} stops with ${px(accepted, step)}`
          : `${verb} ${coin} stop ${prep} ${px(accepted, step)}`,
        detail: multiStops
          ? `Replaces the ${existingStops.length} standing stops on the ${quantity(pos.size)} ${coin} ${pos.side} with one stop at ${px(accepted, step)} while the other version keeps the original stops. Stops fill at the trigger within a modeled minute or at the opening quote after a gap.`
          : existingStop?.triggerPrice
            ? `Moves the standing ${px(existingStop.triggerPrice, market.tickSize)} stop on the ${quantity(pos.size)} ${coin} ${pos.side} to ${px(accepted, step)} while the other version keeps the original stop. Stops fill at the trigger within a modeled minute or at the opening quote after a gap.`
            : `Protects the ${quantity(pos.size)} ${coin} ${pos.side} while the other version does nothing. Stops fill at the trigger within a modeled minute or at the opening quote after a gap.`,
      });
      return;
    }

    if (tab === 'close') {
      if (closeShare === 'all' && scenario.positions.length > 1) {
        setReviewing({
          decision: { kind: 'close_all' },
          summary: `Close all ${scenario.positions.length} positions`,
          detail: 'Closes every open position at the opening bid or ask while the other version does nothing.',
        });
        return;
      }
      const pctLabel = closeShare === '1' ? 'all' : 'half';
      const size = closeShare === '1' ? pos.size : toStep(mul(pos.size, '0.5', 'floor'), market.lotSize, 'floor');
      if (cmp(size, '0') <= 0) {
        setError('Half is smaller than one order step. Choose Close all.');
        return;
      }
      setReviewing({
        decision: { kind: 'close', symbol: pos.symbol, share: closeShare === '0.5' ? '0.5' : '1', orderType: 'market', price: null },
        summary: `Close ${pctLabel} of ${coin} at market`,
        detail: `Exits ${quantity(size)} ${coin} at the simulated ${pos.side === 'long' ? 'bid' : 'ask'} of ${px(pos.side === 'long' ? market.bid : market.ask, market.tickSize)} while the other version does nothing.`,
      });
      return;
    }

    if (tab === 'margin') {
      if (!isIso) {
        setError('This position uses cross margin — it already draws from all free cash.');
        return;
      }
      const cleaned = plainly(marginText.replace(/[$\s]/g, ''));
      if (!isDec(cleaned) || cmp(cleaned, '0') <= 0) {
        setError('Enter a dollar amount above zero.');
        return;
      }
      if (cmp(cleaned, scenario.free) > 0) {
        setError(`Only ${usd(scenario.free)} is free to add at this minute.`);
        return;
      }
      setReviewing({
        decision: { kind: 'margin', symbol: pos.symbol, direction: 'add', amount: cleaned },
        summary: `Add ${usd(cleaned)} margin to ${coin}`,
        detail: `Adds cash from the ${usd(scenario.free)} available and keeps the full ${quantity(pos.size)} ${coin} position open.`,
      });
      return;
    }

    setReviewing({
      decision: { kind: 'flip', symbol: pos.symbol },
      summary: `Reverse ${coin} to ${pos.side === 'long' ? 'short' : 'long'}`,
      detail: `Closes ${quantity(pos.size)} ${coin} ${pos.side} and opens the same size ${pos.side === 'long' ? 'short' : 'long'} at ${px(pos.side === 'long' ? market.bid : market.ask, market.tickSize)}.`,
    });
  }

  return (
    <div className="rp-mobile-ticket">
      <div className="rp-m-tabs tabs" role="tablist" aria-label="Change one decision">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'stop'}
          onClick={() => {
            setTab('stop');
            setReviewing(null);
            setError('');
          }}
        >
          {existingStop?.triggerPrice ? 'Move stop' : 'Set stop'}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'close'}
          onClick={() => {
            setTab('close');
            setReviewing(null);
            setError('');
          }}
        >
          Close
        </button>
        {isIso ? (
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'margin'}
            onClick={() => {
              setTab('margin');
              setReviewing(null);
              setError('');
            }}
          >
            Add margin
          </button>
        ) : null}
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'flip'}
          onClick={() => {
            setTab('flip');
            setReviewing(null);
            setError('');
          }}
        >
          Reverse
        </button>
      </div>

      {!reviewing ? (
        <div className="rp-m-body">
          {tab === 'stop' ? (
            <>
              {multiStops ? (
                <p className="rp-m-note">
                  Standing stops at this minute: <b>{existingStops.map((s) => px(s.triggerPrice ?? '0', market.tickSize)).join(', ')}</b>
                </p>
              ) : existingStop?.triggerPrice ? (
                <p className="rp-m-note">
                  Standing stop at this minute: <b>{px(existingStop.triggerPrice, market.tickSize)}</b>
                </p>
              ) : stopMayBeMissing ? (
                <p className="dim rp-m-note">A stop that stood then may be missing: Hyperliquid doesn’t show them all.</p>
              ) : null}
              <label className="rp-m-field">
                <span>
                  {existingStop?.triggerPrice ? 'New stop price' : 'Stop price'} ({pos.side === 'long' ? 'below' : 'above'}{' '}
                  {px(market.markPrice, market.tickSize)})
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  data-open=""
                  value={stopText}
                  onChange={(e) => setStopText(e.target.value)}
                  placeholder="Stop price"
                />
              </label>
            </>
          ) : null}

          {tab === 'close' ? (
            <div className="rp-m-seg picks">
              <button type="button" aria-pressed={closeShare === '0.5'} onClick={() => setCloseShare('0.5')}>
                Close half of {coin}
              </button>
              <button type="button" aria-pressed={closeShare === '1'} onClick={() => setCloseShare('1')}>
                Close {coin}
              </button>
              {scenario.positions.length > 1 ? (
                <button type="button" aria-pressed={closeShare === 'all'} onClick={() => setCloseShare('all')}>
                  Close everything
                </button>
              ) : null}
            </div>
          ) : null}

          {tab === 'margin' ? (
            <label className="rp-m-field">
              <span>Add margin in dollars (free: {usd(scenario.free)})</span>
              <input
                type="text"
                inputMode="decimal"
                data-open=""
                value={marginText}
                onChange={(e) => setMarginText(e.target.value)}
                placeholder="Amount"
              />
            </label>
          ) : null}

          {tab === 'flip' ? (
            <p className="rp-m-note">
              Close {quantity(pos.size)} {coin} {pos.side} and open the same size {pos.side === 'long' ? 'short' : 'long'} at market.
            </p>
          ) : null}

          {error ? (
            <p className="down rp-m-err" role="alert">
              {error}
            </p>
          ) : null}

          <div className="rp-m-actions">
            {tab === 'stop' && existingStop?.triggerPrice ? (
              <button type="button" className="press quiet" disabled={running} onClick={reviewRemoveStop}>
                {multiStops ? 'Remove all stops' : 'Remove stop'}
              </button>
            ) : null}
            <button type="button" className="press" disabled={running} onClick={openReview}>
              Review decision
            </button>
          </div>
        </div>
      ) : (
        <div ref={review} className="rp-m-review" role="region" aria-label="Review your decision">
          <div className="dim rp-m-kicker">Simulation · Account untouched</div>
          <div className="rp-m-rev-title">{reviewing.summary}</div>
          <p className="rp-m-note">{reviewing.detail} Simulated fills assume unlimited depth. Actual slippage is unknown.</p>
          <div className="rp-m-actions">
            <button type="button" className="press quiet" disabled={running} onClick={() => setReviewing(null)}>
              Back
            </button>
            <button type="button" className="press" disabled={running} onClick={() => onRun(reviewing.decision)}>
              {running ? 'Running…' : 'Run both futures'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
