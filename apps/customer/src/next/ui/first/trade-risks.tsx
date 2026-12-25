import { useEffect, useMemo, useState } from 'react';
import { coverOf, shareCovered } from '../../base/cover.ts';
import { abs, cmp } from '../../base/dec.ts';
import { byLoss, DEFAULT_MOVE } from '../../base/trade-risk.ts';
import type { Danger, Position } from '../../plug.ts';
import { baseOf, coinOf, needs } from '../columns/trail.ts';
import { cash, Face, marketsBy, pct, tone, useKnown, useOpen, usePlug } from '../columns/kit.tsx';
import { isLeft } from '../columns/left.ts';
import { useReading } from './book.tsx';
import './trade-risks.css';

// A missing order response still needs its own action, even on a market in the comparison.
export function otherNeeds(plug: Parameters<typeof needs>[0], positions: readonly Position[] | null) {
  const markets = new Set(positions?.map((p) => p.market));
  return needs(plug).filter((n) => !n.market || n.page.k === 'lost' || !markets.has(n.market));
}

function reasons(p: Position, dangers: readonly Danger[]) {
  const cover = coverOf(p);
  const parts = [
    cover.is === 'part'
      ? 'Stop covers ' + shareCovered(cover, p.size)
      : cover.is === 'none'
        ? 'No stop'
        : cover.is === 'whole'
          ? 'Stop set'
          : cover.is === 'late'
            ? 'Stop after liquidation'
            : cover.is === 'fired'
              ? 'Stop still filling'
              : 'Stops unknown',
  ];
  if (p.room !== null && cmp(p.room, '0.1') <= 0) parts.push('Liquidation ' + pct(p.room, 1, false) + ' away');
  for (const d of dangers) {
    if (d.market !== p.market || d.draft || isLeft(d)) continue;
    if (d.kind === 'weekend' || d.kind === 'closed market') parts.push('May jump at open');
    if (d.kind === 'funding') parts.push('High funding');
    if (d.kind === 'crash') parts.push('Sharp move');
    if (d.kind === 'near liquidation' && p.room === null) parts.push('Near liquidation');
  }
  return [...new Set(parts)].join(' · ');
}

type Rows = ReturnType<typeof byLoss<Position>>;
type Choice = { onLead?: ((market: string) => void) | undefined };
export function TradeRisks({ onLead }: Choice) {
  const r = useReading();
  if (!r) return <LiveRisks onLead={onLead} />;
  return r.ready ? (
    <Comparison rows={r.ranked} percent={r.percent} chosen={r.focus?.market} select={r.choose} />
  ) : (
    <p className="words">Reading trades…</p>
  );
}

// Ordinary Home listens here, so that a price change needn't redraw all its charts.
function LiveRisks({ onLead }: Choice) {
  const plug = usePlug(),
    open = useOpen(),
    positions = useKnown(plug.positions),
    orders = useKnown(plug.orders),
    account = useKnown(plug.account);
  const rows = useMemo(() => byLoss(plug.whatIf, positions ?? []), [plug, positions, orders, account]);
  const [pinned, pin] = useState<string>();
  const lead = rows.find((x) => x.trade.market === pinned) ?? rows[0];
  const market = lead?.trade.market;
  const ready = plug.positions.read().is === 'known' && plug.orders.read().is === 'known' && plug.account.read().is === 'known';
  useEffect(() => {
    if (ready && market) {
      pin(market);
      onLead?.(market);
    }
  }, [ready, market, onLead]);
  if (!ready) return <p className="words">Waiting for current positions, orders and margin.</p>;
  return <Comparison rows={rows} percent={DEFAULT_MOVE} lead={lead} select={(market) => open('', coinOf(plug, market))} />;
}

function Comparison({
  rows,
  percent,
  chosen,
  lead,
  select,
}: {
  rows: Rows;
  percent: number;
  chosen?: string | undefined;
  lead?: Rows[number] | undefined;
  select: (market: string) => void;
}) {
  const plug = usePlug(),
    dangers = useKnown(plug.dangers) ?? [];
  const limited = rows.some((r) => r.unsure);
  return (
    <>
      <div className="risk-head">
        <h2>{dangers.some((d) => d.market && !d.draft && !isLeft(d)) ? 'What needs you' : 'Open risk'}</h2>
        <span>{percent}% against each trade</span>
      </div>
      {lead && lead.change !== null && cmp(lead.change, '0') < 0 ? (
        <p className="risk-lead">
          If {baseOf(plug, lead.trade.market)} {lead.trade.side === 'long' ? 'falls' : 'rises'} {percent}%, you lose{' '}
          <b className="down">{cash(abs(lead.change))}</b>.
        </p>
      ) : null}
      <div className="risk-rows">
        {rows.map(({ trade: p, change, liquidated }) => {
          const symbol = baseOf(plug, p.market);
          return (
            <button
              key={p.market}
              type="button"
              aria-pressed={chosen === undefined ? undefined : chosen === p.market}
              onClick={() => select(p.market)}
            >
              <Face of={symbol} share={marketsBy(plug).get(p.market)?.group === 'stock'} />
              <span>
                <strong>{symbol}</strong> {p.side}{' '}
                <span className="risk-move">
                  {p.side === 'long' ? '−' : '+'}
                  {percent}%
                </span>
                <small>
                  {reasons(p, dangers)}
                  {liquidated.length ? ' · Liquidation of ' + liquidated.map((id) => baseOf(plug, id)).join(', ') : ''}
                </small>
              </span>
              <b className={tone(change)}>{change === null ? 'Unknown' : cash(change, true)}</b>
            </button>
          );
        })}
      </div>
      <p className="risk-note">
        From now · one trade at a time · before fees{limited ? ' · Incomplete margin or stop data' : ''}
        {rows.some((r) => r.liquidated.length) ? ' · The exchange could keep more' : ''}
      </p>
    </>
  );
}
