/**
 * Mobile one-decision ticket & review sheet for Phone size (< 600px).
 * Uses 16px inputs (so mobile browsers never auto-zoom), exact decimal math, and one review before running.
 */
import { useEffect, useRef, useState } from 'react';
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
  const [closeShare, setCloseShare] = useState<'0.5' | '1'>('1');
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
    return (
      <div className="rp-card">
        <p className="rp-dim">No market data available at T0.</p>
      </div>
    );
  }

  if (!pos) {
    const coin = coinOf(market.symbol);
    const firstPos = scenario.positions[0] ?? null;
    const lev = Math.min(10, market.maxLeverage);
    const reviewHedge = () => {
      setError('');
      const cleaned = openUsd.trim().replace(/[$,\s]/g, '');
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
      const fee = div(mul(notional, scenario.takerFeeBps, 'ceil'), '10000', 'ceil');
      const needed = add(div(notional, String(lev), 'ceil'), fee);
      if (cmp(needed, scenario.free) > 0) {
        setError(`Needs ${usd(needed)} free cash (margin + fee); ${usd(scenario.free)} is free at T0.`);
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
        detail: `Opens a ${usd(notional)} ${coin} position at the simulated ${openSide === 'long' ? 'ask' : 'bid'} of ${px(quote, market.tickSize)} while Future A holds.`,
      });
    };
    return (
      <div className="rp-mobile-ticket">
        {!reviewing ? (
          <div className="rp-m-body">
            <p className="rp-m-note">
              No open {coin} position at T0. Open a {coin} hedge here
              {firstPos && onSelectSymbol ? ` or switch back to ${coinOf(firstPos.symbol)}.` : '.'}
            </p>
            <div className="rp-m-seg">
              <button type="button" className={openSide === 'long' ? 'on' : ''} onClick={() => setOpenSide('long')}>
                Long {coin}
              </button>
              <button type="button" className={openSide === 'short' ? 'on' : ''} onClick={() => setOpenSide('short')}>
                Short {coin}
              </button>
            </div>
            <label className="rp-m-field">
              <span>Order value in dollars (free cash: {usd(scenario.free)})</span>
              <input
                type="text"
                inputMode="decimal"
                value={openUsd}
                onChange={(e) => setOpenUsd(e.target.value)}
                placeholder="Order value"
              />
            </label>
            {error ? (
              <p className="rp-err" role="alert">
                {error}
              </p>
            ) : null}
            <div className="rp-m-actions">
              {firstPos && onSelectSymbol ? (
                <button type="button" className="rp-btn" onClick={() => onSelectSymbol(firstPos.symbol)}>
                  Back to {coinOf(firstPos.symbol)}
                </button>
              ) : null}
              <button type="button" className="rp-btn rp-btn-primary" disabled={running} onClick={reviewHedge}>
                Review decision
              </button>
            </div>
          </div>
        ) : (
          <div ref={review} className="rp-m-review" role="region" aria-label="Review your decision">
            <div className="rp-m-rev-kicker">Simulation · Account untouched</div>
            <div className="rp-m-rev-title">{reviewing.summary}</div>
            <p className="rp-m-note">
              {reviewing.detail} Simulated fills assume unlimited depth at the bid or ask. Actual slippage is unknown.
            </p>
            <div className="rp-m-actions">
              <button type="button" className="rp-btn" disabled={running} onClick={() => setReviewing(null)}>
                Back
              </button>
              <button type="button" className="rp-btn rp-btn-primary" disabled={running} onClick={() => onRun(reviewing.decision)}>
                {running ? 'Running…' : 'Run both futures (10s)'}
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  const coin = coinOf(pos.symbol);
  const isIso = pos.marginMode === 'isolated';

  function openReview() {
    setError('');
    if (!pos || !market) return;
    if (tab === 'stop') {
      const cleaned = stopText.trim().replace(/[$,\s]/g, '');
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
      setReviewing({
        decision: {
          kind: 'protect',
          symbol: pos.symbol,
          stopAction: 'set',
          stopPrice: accepted,
          targetAction: 'keep',
          targetPrice: null,
        },
        summary: `Set ${coin} stop at ${px(accepted, step)}`,
        detail: `Protects the ${quantity(pos.size)} ${coin} ${pos.side} while A holds. In this model, stops fill at the trigger within a minute or at the opening quote if price gaps past it.`,
      });
      return;
    }

    if (tab === 'close') {
      const pctLabel = closeShare === '1' ? 'all' : 'half';
      const size = closeShare === '1' ? pos.size : toStep(mul(pos.size, '0.5', 'floor'), market.lotSize, 'floor');
      if (cmp(size, '0') <= 0) {
        setError('Half is smaller than one order step. Choose Close all.');
        return;
      }
      setReviewing({
        decision: { kind: 'close', symbol: pos.symbol, share: closeShare, orderType: 'market', price: null },
        summary: `Close ${pctLabel} of ${coin} at market`,
        detail: `Exits ${quantity(size)} ${coin} at the simulated ${pos.side === 'long' ? 'bid' : 'ask'} of ${px(pos.side === 'long' ? market.bid : market.ask, market.tickSize)} while Future A holds.`,
      });
      return;
    }

    if (tab === 'margin') {
      if (!isIso) {
        setError('This position uses cross margin — it already draws from all free cash.');
        return;
      }
      const cleaned = marginText.trim().replace(/[$,\s]/g, '');
      if (!isDec(cleaned) || cmp(cleaned, '0') <= 0) {
        setError('Enter a dollar amount above zero.');
        return;
      }
      if (cmp(cleaned, scenario.free) > 0) {
        setError(`Only ${usd(scenario.free)} is free to add at T0.`);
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
      <div className="rp-m-tabs" role="tablist" aria-label="Choose one decision">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'stop'}
          className={tab === 'stop' ? 'on' : ''}
          onClick={() => {
            setTab('stop');
            setReviewing(null);
            setError('');
          }}
        >
          Set stop
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'close'}
          className={tab === 'close' ? 'on' : ''}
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
            className={tab === 'margin' ? 'on' : ''}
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
          className={tab === 'flip' ? 'on' : ''}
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
            <label className="rp-m-field">
              <span>
                Stop price ({coin} mark {px(market.markPrice, market.tickSize)})
              </span>
              <input
                type="text"
                inputMode="decimal"
                value={stopText}
                onChange={(e) => setStopText(e.target.value)}
                placeholder="Stop price"
              />
            </label>
          ) : null}

          {tab === 'close' ? (
            <div className="rp-m-seg">
              <button type="button" className={closeShare === '0.5' ? 'on' : ''} onClick={() => setCloseShare('0.5')}>
                Close half (50%)
              </button>
              <button type="button" className={closeShare === '1' ? 'on' : ''} onClick={() => setCloseShare('1')}>
                Close all (100%)
              </button>
            </div>
          ) : null}

          {tab === 'margin' ? (
            <label className="rp-m-field">
              <span>Add margin (free cash: {usd(scenario.free)})</span>
              <input
                type="text"
                inputMode="decimal"
                value={marginText}
                onChange={(e) => setMarginText(e.target.value)}
                placeholder="Dollars to add"
              />
            </label>
          ) : null}

          {tab === 'flip' ? (
            <p className="rp-m-note">
              Close {quantity(pos.size)} {coin} {pos.side} and reverse to the same size {pos.side === 'long' ? 'short' : 'long'} at{' '}
              {px(pos.side === 'long' ? market.bid : market.ask, market.tickSize)}.
            </p>
          ) : null}

          {error ? (
            <p className="rp-err" role="alert">
              {error}
            </p>
          ) : null}

          <div className="rp-m-actions">
            <button type="button" className="rp-btn rp-btn-primary" disabled={running} onClick={openReview}>
              Review decision
            </button>
          </div>
        </div>
      ) : (
        <div ref={review} className="rp-m-review" role="region" aria-label="Review your decision">
          <div className="rp-m-rev-kicker">Simulation · Account untouched</div>
          <div className="rp-m-rev-title">{reviewing.summary}</div>
          <p className="rp-m-note">
            {reviewing.detail} Simulated fills assume unlimited depth at the bid or ask. Actual slippage is unknown.
          </p>
          <div className="rp-m-actions">
            <button type="button" className="rp-btn" disabled={running} onClick={() => setReviewing(null)}>
              Back
            </button>
            <button type="button" className="rp-btn rp-btn-primary" disabled={running} onClick={() => onRun(reviewing.decision)}>
              {running ? 'Running…' : 'Run both futures (10s)'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
