import { dayDate, clockTime } from './shared';
import { useLive } from './use-live';
import { useState } from 'react';
import type { Market, Plug, Spread, SpreadTerms } from '../plug';
import { workingSpread } from './spread';
import { spreadSize } from './spread-size';
import { cmp } from './dec';
import { money } from './format';
import './spread.css';

export function SpreadField({
  market,
  mark,
  size,
  value,
  change,
  protectedFills,
}: {
  market: Market;
  protectedFills: boolean;
  mark: string | null;
  size: string | null;
  value: SpreadTerms | null;
  change: (v: SpreadTerms | null) => void;
}) {
  const info =
    value &&
    spreadSize(value, { lot: market.sizeStep, minimum: market.unread?.includes('minValue') ? null : market.minValue, mark, total: size });
  return (
    value && (
      <>
        <label>
          <input
            type="number"
            aria-label="Minutes"
            value={value.minutes || ''}
            min={5}
            max={180}
            step={1}
            onChange={(e) => change({ ...value, minutes: Number(e.target.value) })}
          />{' '}
          min
        </label>
        <label>
          <input type="checkbox" checked={value.vary} onChange={(e) => change({ ...value, vary: e.target.checked })} />
          Vary sizes
        </label>
        <div data-own>
          {info ? (
            <>
              {info.pieces} pieces{info.each ? ' · about ' + info.each + ' ' + market.base + ' each' : ''} · minimum {info.smallest}{' '}
              {market.base} total
            </>
          ) : (
            '5 to 180 whole minutes · waiting for valid terms'
          )}
        </div>
        <div className={protectedFills ? '' : 'warn'}>
          {protectedFills
            ? 'The stop covers each fill. Stopping the spread keeps the trade and its stop.'
            : 'No automatic stop on new fills. Stopping leaves the filled trade open.'}
        </div>
      </>
    )
  );
}
function status(row: Spread, at: number) {
  if (row.status === 'cancelling') return 'Stopping · a piece may still fill';
  if (row.stopEnded) return 'Spread ended · stop fired, changed or removed';
  if (row.status === 'failed') return row.stop ? 'Spread ended early · check fills and stop' : 'Ended early';
  if (row.status === 'cancelled') return 'Stopped';
  if (row.status === 'completed') return cmp(row.totalQty, row.filled) === 0 ? 'Filled' : 'Ended short';
  if (row.paused) return 'Paused';
  if (row.pausedByPlatform) return 'Market paused';
  if (!row.endsAt) return 'Running';
  const seconds = Math.ceil((Date.parse(row.endsAt) - at) / 1000);
  return seconds > 60 ? `~${Math.ceil(seconds / 60)} min left` : seconds > 0 ? `~${seconds}s left` : 'Finishing';
}
function Line({ row, plug, at, old, history }: { row: Spread; plug: Plug; at: number; old: boolean; history: boolean }) {
  const positions = useLive(plug.positions);
  const still =
    !history &&
    row.sent > 0 &&
    row.status === 'active' &&
    !row.paused &&
    positions.is === 'known' &&
    !positions.value.some((p) => p.market === row.symbol);
  const [busy, start] = useState(false),
    [failed, warn] = useState(false);
  async function change(action: 'stop' | 'pause' | 'resume') {
    if (!plug.spreads || busy) return;
    start(true);
    warn(false);
    try {
      warn(!(await plug.spreads.change(row, action)));
    } catch {
      warn(true);
    } finally {
      start(false);
    }
  }
  return (
    <div className="spreadLine" data-own>
      <strong>
        {row.symbol.replace(/-PERP$/, '')} · {row.side === 'buy' ? 'Buy' : 'Sell'} spread
      </strong>
      <span>
        {row.filled} / {row.totalQty} filled
      </span>
      <span title={row.average ?? undefined}>
        Avg {row.average ? money(row.average, { places: cmp(row.average, '1') < 0 ? 8 : cmp(row.average, '100') < 0 ? 4 : 2 }) : '—'}
      </span>
      <span>
        {old ? 'Last read · ' : ''}
        {status(row, at)}
      </span>
      {still && <span role="alert">No open position. The spread is still {row.side === 'buy' ? 'buying' : 'selling'}.</span>}
      {history ? (
        <span>
          {row.fillIds.length} {row.fillIds.length === 1 ? 'fill' : 'fills'} · {dayDate(row.createdAt)}, {clockTime(row.createdAt)}
        </span>
      ) : (
        (row.status === 'active' || row.status === 'sending') && (
          <>
            {row.status === 'active' && (
              <button type="button" disabled={busy || (old && row.paused)} onClick={() => void change(row.paused ? 'resume' : 'pause')}>
                {row.paused ? 'Resume' : 'Pause'}
              </button>
            )}
            <button type="button" disabled={busy} className="stopSpread" onClick={() => void change('stop')}>
              Stop spread
            </button>
          </>
        )
      )}
      {failed && <span role="alert">Change unconfirmed. Check again.</span>}
    </div>
  );
}

export function Rows({
  rows,
  plug,
  markets,
  at,
  old,
  history,
}: {
  rows: readonly Spread[];
  plug: Plug;
  markets?: readonly string[] | undefined;
  at: number;
  old: boolean;
  history: boolean;
}) {
  const list = rows.filter(
    (row) =>
      (history ||
        workingSpread(row) ||
        ((row.stopEnded || row.status === 'failed') && row.endedAt && at - Date.parse(row.endedAt) < 180000)) &&
      (!markets || markets.includes(row.symbol)),
  );
  if (!list.length) return null;
  return (
    <div className="spreadRows">
      {list.map((row) => (
        <Line key={row.id} plug={plug} row={row} at={at} old={old} history={history} />
      ))}
    </div>
  );
}
