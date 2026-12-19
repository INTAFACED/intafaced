import { useEffect, useMemo, useRef, useState } from 'react';
import { num } from '../../data/figures';
import { navigate } from '../../app/location';
import { getMine, setMine, useMine } from '../box/mine';
import { n } from '../box/store';
import { openForm, openPageMenu, useUi } from '../box/ui';
import { Sparkline } from './Charts';
import type { KeyBarState } from './ProDeskView';
import { useTerminalSnapshot, type TerminalMarket } from './ticker';

type Tab = 'all' | 'perps' | 'spot' | 'favs' | 'gainers' | 'losers';
type SortKey = 'coin' | 'last' | 'changePct' | 'volume24h' | 'openInterest' | 'fundingRate';

function fmtCompactUsd(valStr: string): string {
  const v = Number(valStr);
  if (!Number.isFinite(v)) return '-';
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}K`;
  return `$${v.toFixed(0)}`;
}

export function MarketsView({ onKeyBar }: { onKeyBar: (s: KeyBarState) => void }) {
  const snap = useTerminalSnapshot();
  const mine = useMine();
  const boxUi = useUi();

  const [tab, setTab] = useState<Tab>('all');
  const [filter, setFilter] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('volume24h');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [cursor, setCursor] = useState(0);
  const filterRef = useRef<HTMLInputElement | null>(null);
  const rowRefs = useRef<(HTMLTableRowElement | null)[]>([]);

  const watchedSet = useMemo(() => new Set(mine.watched), [mine.watched]);

  const counts = useMemo(() => {
    const all = snap.markets.length;
    const perps = snap.markets.filter((m) => m.perp !== null).length;
    const spot = snap.markets.filter((m) => m.spot !== null).length;
    const favs = snap.markets.filter((m) => watchedSet.has(m.coin)).length;
    const gainers = snap.markets.filter((m) => n(m.changePct) > 0n).length;
    const losers = snap.markets.filter((m) => n(m.changePct) < 0n).length;
    return { all, perps, spot, favs, gainers, losers };
  }, [snap.markets, watchedSet]);

  const rows = useMemo(() => {
    const q = filter.trim().toLowerCase();
    let list = snap.markets.filter((m) => {
      if (tab === 'perps' && !m.perp) return false;
      if (tab === 'spot' && !m.spot) return false;
      if (tab === 'favs' && !watchedSet.has(m.coin)) return false;
      if (tab === 'gainers' && n(m.changePct) <= 0n) return false;
      if (tab === 'losers' && n(m.changePct) >= 0n) return false;
      if (q && !m.coin.toLowerCase().includes(q) && !m.name.toLowerCase().includes(q) && !m.symbol.toLowerCase().includes(q)) return false;
      return true;
    });

    list = [...list].sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'coin') cmp = a.coin.localeCompare(b.coin);
      else {
        const av = n(a[sortKey]);
        const bv = n(b[sortKey]);
        cmp = av > bv ? 1 : av < bv ? -1 : 0;
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return list;
  }, [snap.markets, tab, filter, watchedSet, sortKey, sortDir]);

  const safeCursor = Math.min(cursor, Math.max(0, rows.length - 1));
  const selected: TerminalMarket | undefined = rows[safeCursor];

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    else {
      setSortKey(key);
      setSortDir(key === 'coin' ? 'asc' : 'desc');
    }
  };

  const toggleStar = (coin: string) => {
    const cur = getMine().watched;
    setMine({ watched: cur.includes(coin) ? cur.filter((c) => c !== coin) : [...cur, coin] });
  };

  useEffect(() => {
    const el = rowRefs.current[safeCursor];
    if (el) el.scrollIntoView({ block: 'nearest' });
  }, [safeCursor]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented || boxUi.open || boxUi.page) return;
      const inInput = Boolean((e.target as HTMLElement | null)?.closest('input, textarea'));
      if (e.key === 'Escape' && inInput) {
        e.preventDefault();
        setFilter('');
        (e.target as HTMLElement).blur();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setCursor((c) => Math.min(Math.max(0, rows.length - 1), c + 1));
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setCursor((c) => Math.max(0, c - 1));
        return;
      }
      if (inInput || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Enter' && selected) {
        e.preventDefault();
        navigate(`/coin/${selected.coin}`);
      } else if ((e.key === 'd' || e.key === 'D') && selected?.perp) {
        e.preventDefault();
        navigate(`/trade/futures?symbol=${encodeURIComponent(selected.perp)}`);
      } else if ((e.key === 's' || e.key === 'S') && selected) {
        e.preventDefault();
        toggleStar(selected.coin);
      } else if ((e.key === 'b' || e.key === 'B') && selected) {
        e.preventDefault();
        openForm({ form: 'trade', side: 'buy', coin: selected.coin });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [boxUi.open, boxUi.page, rows.length, selected]);

  useEffect(() => {
    onKeyBar({
      context: selected
        ? `Markets · ${rows.length} listed · ${selected.symbol} (${selected.last})`
        : `Markets · ${rows.length} instruments`,
      enterLabel: selected ? `Open ${selected.name}` : 'Open market',
      onEnter: selected ? () => navigate(`/coin/${selected.coin}`) : undefined,
      secondary: [
        { key: '↑↓', label: 'Move row' },
        {
          key: 'D',
          label: 'Pro Desk',
          onClick: () => selected?.perp && navigate(`/trade/futures?symbol=${encodeURIComponent(selected.perp)}`),
        },
        { key: 'S', label: 'Watch', onClick: () => selected && toggleStar(selected.coin) },
      ],
    });
  }, [onKeyBar, rows.length, selected]);

  const sortArrow = (k: SortKey) => (sortKey === k ? (sortDir === 'desc' ? ' ↓' : ' ↑') : '');

  return (
    <div className="term-screener" data-testid="term-markets-screener">
      <div className="term-screener-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div className="term-filter-input">
            <span className="t-muted" style={{ fontSize: 11 }}>
              ⌕
            </span>
            <input
              ref={filterRef}
              aria-label="Filter markets"
              placeholder="Filter ticker or name…"
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                setCursor(0);
              }}
            />
            {filter ? (
              <button
                type="button"
                className="term-mini-btn"
                style={{ height: 16, padding: '0 4px', border: 0 }}
                onClick={() => setFilter('')}
              >
                ×
              </button>
            ) : null}
          </div>

          <div className="term-tabs">
            {(
              [
                ['all', 'All', counts.all],
                ['perps', 'Perps', counts.perps],
                ['spot', 'Spot', counts.spot],
                ['favs', 'Favourites', counts.favs],
                ['gainers', 'Gainers', counts.gainers],
                ['losers', 'Losers', counts.losers],
              ] as const
            ).map(([id, label, count]) => (
              <button
                key={id}
                type="button"
                className="term-tab"
                data-active={tab === id}
                onClick={() => {
                  setTab(id);
                  setCursor(0);
                }}
              >
                {label} <span className="term-count-badge">{count}</span>
              </button>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 11, color: 'var(--t-text-3)' }}>
          <span className="t-up">● Verified to trade</span>
          <span className="t-mono">Quote: USDC</span>
        </div>
      </div>

      <div className="term-table-wrap">
        <table className="term-table term-screener-table" data-testid="term-markets-table">
          <thead>
            <tr>
              <th style={{ width: '3%', textAlign: 'center' }} onClick={() => setTab((t) => (t === 'favs' ? 'all' : 'favs'))}>
                ★
              </th>
              <th style={{ width: '16%' }} className="is-left" onClick={() => toggleSort('coin')}>
                Market{sortArrow('coin')}
              </th>
              <th style={{ width: '8%' }} className="is-left">
                Type
              </th>
              <th style={{ width: '11%' }} onClick={() => toggleSort('last')}>
                Last Price{sortArrow('last')}
              </th>
              <th style={{ width: '9%' }} onClick={() => toggleSort('changePct')}>
                24h Chg{sortArrow('changePct')}
              </th>
              <th style={{ width: '12%' }}>24h High / Low</th>
              <th style={{ width: '10%' }} onClick={() => toggleSort('volume24h')}>
                24h Vol{sortArrow('volume24h')}
              </th>
              <th style={{ width: '9%' }} onClick={() => toggleSort('openInterest')}>
                Open Int.{sortArrow('openInterest')}
              </th>
              <th style={{ width: '8%' }} onClick={() => toggleSort('fundingRate')}>
                Funding{sortArrow('fundingRate')}
              </th>
              <th style={{ width: '6%' }}>24h</th>
              <th style={{ width: '8%' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m, idx) => {
              const up = n(m.changePct) >= 0n;
              const starred = watchedSet.has(m.coin);
              const isSelected = idx === safeCursor;
              return (
                <tr
                  key={m.symbol}
                  ref={(el) => {
                    rowRefs.current[idx] = el;
                  }}
                  data-bar-row="markets"
                  data-thing={`coin:${m.coin}`}
                  data-selected={isSelected || undefined}
                  className={m.flash === 'up' ? 't-flash-up' : m.flash === 'down' ? 't-flash-down' : undefined}
                  onClick={() => setCursor(idx)}
                  onDoubleClick={() => navigate(`/coin/${m.coin}`)}
                >
                  <td style={{ textAlign: 'center', padding: 0 }}>
                    <button
                      type="button"
                      aria-label={`Watch ${m.coin}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleStar(m.coin);
                      }}
                      style={{
                        appearance: 'none',
                        border: 0,
                        background: 'transparent',
                        color: starred ? '#f2c14e' : 'var(--t-text-3)',
                        cursor: 'pointer',
                        fontSize: 12,
                        width: 24,
                        height: 22,
                      }}
                    >
                      {starred ? '★' : '☆'}
                    </button>
                  </td>
                  <td className="is-left">
                    <strong style={{ color: 'var(--t-text-1)' }}>{m.coin}</strong>{' '}
                    <span className="t-muted" style={{ fontFamily: 'var(--t-font-ui)', fontSize: 11 }}>
                      {m.name}
                    </span>
                  </td>
                  <td className="is-left">
                    <span className="t-muted" style={{ fontSize: 10.5 }}>
                      {m.perp && m.spot ? `PERP ${m.maxLeverage}x · SPOT` : m.perp ? `PERP ${m.maxLeverage}x` : 'SPOT'}
                    </span>
                  </td>
                  <td style={{ fontWeight: 500 }}>{m.last}</td>
                  <td className={up ? 't-up' : 't-down'}>{num.percent(m.changePct)}</td>
                  <td className="t-muted" style={{ fontSize: 11 }}>
                    {m.high24h} / {m.low24h}
                  </td>
                  <td>{fmtCompactUsd(m.volume24h)}</td>
                  <td className="t-muted">{m.perp ? fmtCompactUsd(m.openInterest) : '-'}</td>
                  <td className={n(m.fundingRate) >= 0n ? 't-up' : 't-down'}>{m.perp ? num.percent(m.fundingRate) : '-'}</td>
                  <td>
                    <Sparkline points={m.spark} up={up} />
                  </td>
                  <td>
                    <div className="term-row-actions">
                      {m.perp ? (
                        <button
                          type="button"
                          className="term-mini-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            navigate(`/trade/futures?symbol=${encodeURIComponent(m.perp!)}`);
                          }}
                        >
                          Desk
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="term-mini-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            openForm({ form: 'trade', side: 'buy', coin: m.coin });
                          }}
                        >
                          Buy
                        </button>
                      )}
                      <button
                        type="button"
                        className="term-more-btn"
                        aria-label={`More actions for ${m.coin}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          const r = e.currentTarget.getBoundingClientRect();
                          openPageMenu(
                            { kind: 'coin', coin: m.coin },
                            Math.min(r.left - 180, window.innerWidth - 260),
                            Math.min(r.bottom + 4, window.innerHeight - 280),
                          );
                        }}
                      >
                        ⋯
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={11} style={{ textAlign: 'center', height: 80, color: 'var(--t-text-2)' }}>
                  No market matches &ldquo;{filter}&rdquo;.{' '}
                  <button
                    type="button"
                    className="term-mini-btn"
                    style={{ marginLeft: 8 }}
                    onClick={() => {
                      setFilter('');
                      setTab('all');
                    }}
                  >
                    Clear
                  </button>
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}
