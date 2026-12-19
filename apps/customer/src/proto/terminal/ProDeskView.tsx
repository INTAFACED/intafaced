import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { add, ratio, sub, times, toFixedString } from '../../data/decimal';
import { num } from '../../data/figures';
import { navigate } from '../../app/location';
import { doAction, openBox, openForm, openPageMenu, say, useUi } from '../box/ui';
import { perpDraft, type PerpSpec } from '../box/actions';
import { planOf, type Plan } from '../box/plan';
import { n, useWorld } from '../box/store';
import { TerminalCandleChart, DailyPnlChart, type PriceLineSpec } from './Charts';
import {
  cancelTerminalOrder,
  ensureSymbolLoaded,
  marketForCoin,
  setActiveTickerSymbol,
  useTerminalSnapshot,
  type TerminalPosition,
} from './ticker';

export type KeyBarState = {
  context: string;
  peeking?: boolean;
  enterLabel: string;
  onEnter?: () => void;
  secondary?: readonly { key: string; label: string; onClick?: () => void }[];
};

const INTERVALS = ['1m', '5m', '15m', '1h', '4h', '1D'] as const;
const LINK_COLORS = ['#3ce0a0', '#60a5fa', '#f2c14e', '#a78bfa'] as const;

function fmtCountdown(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `00:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function fmtCompactUsd(valStr: string): string {
  const v = Number(valStr);
  if (!Number.isFinite(v)) return '-';
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}K`;
  return `$${v.toFixed(0)}`;
}

export function ProDeskView({
  search,
  activePreset,
  privacy,
  hotkeysEnabled,
  onSelectPreset,
  onKeyBar,
}: {
  search: string;
  activePreset: string;
  privacy: boolean;
  hotkeysEnabled: boolean;
  onSelectPreset: (preset: string) => void;
  onKeyBar: (state: KeyBarState) => void;
}) {
  const snap = useTerminalSnapshot();
  const world = useWorld();
  const boxUi = useUi();

  const urlSymbolRaw = new URLSearchParams(search).get('symbol')?.toUpperCase() || 'BTC-PERP';
  const urlMarket = useMemo(() => marketForCoin(snap.markets, urlSymbolRaw), [snap.markets, urlSymbolRaw]);
  const urlSymbol = urlMarket.symbol;

  // Order draft state — determines Peek vs Replace!
  const [ticketSymbol, setTicketSymbol] = useState<string>(urlSymbol);
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [orderType, setOrderType] = useState<'Market' | 'Limit' | 'Stop' | 'TWAP'>('Market');
  const [limitPrice, setLimitPrice] = useState<string>('');
  const [sizeText, setSizeText] = useState<string>('');
  const [sizeUnit, setSizeUnit] = useState<'coin' | 'usdc'>('coin');
  const [leverage, setLeverage] = useState<number>(10);
  const [marginMode, setMarginMode] = useState<'Cross' | 'Isolated'>('Cross');
  const [reduceOnly, setReduceOnly] = useState<boolean>(false);
  const [postOnly, setPostOnly] = useState<boolean>(false);
  const [tif, setTif] = useState<'GTC' | 'IOC'>('GTC');
  const [tpPrice, setTpPrice] = useState<string>('');
  const [slPrice, setSlPrice] = useState<string>('');

  // Chart & panel controls
  const [interval, setInterval] = useState<(typeof INTERVALS)[number]>('15m');
  const [showEma, setShowEma] = useState<boolean>(true);
  const [measure, setMeasure] = useState<boolean>(false);
  const [linkGroup, setLinkGroup] = useState<number>(0);
  const [bookTab, setBookTab] = useState<'book' | 'trades' | 'dom'>('book');
  const [blotterTab, setBlotterTab] = useState<'positions' | 'orders' | 'history' | 'funding' | 'calc'>('positions');
  const [selectedPos, setSelectedPos] = useState<string | null>(null);
  const [calcEntry, setCalcEntry] = useState<string>('58847');
  const [calcExit, setCalcExit] = useState<string>('61500');
  const [calcQty, setCalcQty] = useState<string>('0.25');

  const sizeInputRef = useRef<HTMLInputElement | null>(null);
  const hasDraft = sizeText.trim().length > 0 && n(sizeText) > 0n;

  // Peek vs Replace rule (BRIEF.md §4):
  // - While browsing (no draft): URL symbol replaces ticketSymbol.
  // - While editing an order (hasDraft): URL symbol != ticketSymbol enters PEEK mode!
  useEffect(() => {
    if (!hasDraft && urlSymbol !== ticketSymbol) {
      setTicketSymbol(urlSymbol);
      setLimitPrice('');
    }
  }, [urlSymbol, hasDraft, ticketSymbol]);

  const isPeeking = hasDraft && urlSymbol !== ticketSymbol;
  const chartMarket = urlMarket;
  const ticketMarket = useMemo(() => marketForCoin(snap.markets, ticketSymbol), [snap.markets, ticketSymbol]);

  // Keep ticker focused on the visible chart symbol
  useEffect(() => {
    setActiveTickerSymbol(chartMarket.symbol);
    ensureSymbolLoaded(chartMarket.symbol);
    if (activePreset === 'two-charts') ensureSymbolLoaded(chartMarket.symbol === 'ETH-PERP' ? 'BTC-PERP' : 'ETH-PERP');
  }, [chartMarket.symbol, activePreset]);

  const exitPeek = useCallback(() => {
    if (!isPeeking) return;
    navigate(`/trade/futures?symbol=${encodeURIComponent(ticketSymbol)}`, true);
    requestAnimationFrame(() => sizeInputRef.current?.focus({ preventScroll: true }));
  }, [isPeeking, ticketSymbol]);

  // Financial calculations for docked order form (BigInt scaled math only — Rule #2)
  const futuresFree = world.ready ? world.cash.futures : '22953.00';
  const totalMarginUsed = useMemo(() => snap.positions.reduce((acc, p) => add(acc, n(p.margin)), 0n), [snap.positions]);
  const totalUpnl = useMemo(() => snap.positions.reduce((acc, p) => add(acc, n(p.unrealisedPnl)), 0n), [snap.positions]);
  const perpEquity = add(add(n(futuresFree), totalMarginUsed), totalUpnl);
  const marginRatioPct = perpEquity > 0n ? Number((totalMarginUsed * 1000n) / perpEquity) / 10 : 0;

  const resolvedCoinSize = useMemo(() => {
    const trimmed = sizeText.trim();
    if (!trimmed) return '';
    if (sizeUnit === 'coin') return trimmed;
    const px = n(ticketMarket.last);
    if (px <= 0n) return '';
    const qty = ratio(n(trimmed), px);
    return qty && qty > 0n ? toFixedString(qty, Math.max(4, ticketMarket.sizeDecimals)) : '';
  }, [sizeText, sizeUnit, ticketMarket.last, ticketMarket.sizeDecimals]);

  const perpSpec = useMemo<PerpSpec>(() => {
    const base = perpDraft(side, ticketMarket.coin, resolvedCoinSize);
    return {
      ...base,
      leverage: String(leverage),
      type: orderType === 'Limit' ? 'limit' : 'market',
      ...(orderType === 'Limit' && limitPrice.trim() ? { price: limitPrice.trim() } : {}),
      ...(reduceOnly ? { reduceOnly: true } : {}),
    };
  }, [ticketMarket.coin, side, resolvedCoinSize, leverage, orderType, limitPrice, reduceOnly]);

  const perpPlan: Plan | null = useMemo(() => {
    void world.version;
    void snap.tick;
    return planOf(perpSpec);
  }, [perpSpec, world.version, snap.tick]);

  const planLine = (pattern: RegExp) => perpPlan?.lines.find((l) => pattern.test(l.label)) ?? null;
  const estMarginLine = planLine(/margin/i);
  const estLiqLine = planLine(/liquidation/i);
  const estFeeLine = planLine(/fee/i);
  const effectLine = planLine(/flips your position|shrinks your position/i);

  const openTicketReview = useCallback(() => {
    openForm(perpSpec);
  }, [perpSpec]);

  const openLongAction = useCallback(() => {
    doAction('long', { kind: 'coin', coin: chartMarket.coin });
  }, [chartMarket.coin]);

  const openShortAction = useCallback(() => {
    doAction('short', { kind: 'coin', coin: chartMarket.coin });
  }, [chartMarket.coin]);

  // Price lines on chart: Entry, Liquidation, Open Orders, TP/SL
  const chartLines = useMemo<PriceLineSpec[]>(() => {
    const out: PriceLineSpec[] = [];
    const pos = snap.positions.find((p) => p.symbol === chartMarket.symbol);
    if (pos) {
      out.push({
        price: pos.entryPrice,
        label: `${pos.side === 'long' ? 'LONG' : 'SHORT'} ${pos.size} · ${num.moneyChange(pos.unrealisedPnl)}`,
        color: pos.side === 'long' ? '#3ce0a0' : '#ff5c77',
      });
      out.push({
        price: pos.liquidationPrice,
        label: 'LIQ',
        color: '#f2c14e',
        dashed: true,
      });
      const prot = world.protections[pos.symbol];
      if (prot?.takeProfit) out.push({ price: prot.takeProfit, label: 'TP', color: '#3ce0a0', dashed: true });
      if (prot?.stopLoss) out.push({ price: prot.stopLoss, label: 'SL', color: '#ff5c77', dashed: true });
    }
    for (const o of snap.orders) {
      if (o.symbol === chartMarket.symbol) {
        out.push({
          price: o.price,
          label: `${o.side.toUpperCase()} LMT ${o.amount}`,
          color: o.side === 'buy' ? '#60a5fa' : '#f59e0b',
          dashed: true,
        });
      }
    }
    if (!isPeeking && tpPrice && n(tpPrice) > 0n) out.push({ price: tpPrice, label: 'DRAFT TP', color: '#3ce0a0', dashed: true });
    if (!isPeeking && slPrice && n(slPrice) > 0n) out.push({ price: slPrice, label: 'DRAFT SL', color: '#ff5c77', dashed: true });
    return out;
  }, [snap.positions, snap.orders, chartMarket.symbol, world.protections, isPeeking, tpPrice, slPrice]);

  const openFlattenAction = useCallback(() => {
    const target = selectedPos
      ? { kind: 'position' as const, symbol: selectedPos }
      : { kind: 'balance' as const, account: 'futures' as const };
    doAction('flatten', target);
  }, [selectedPos]);

  // Desk keyboard shortcuts + Escape state machine (DESK.md §6)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented) return;
      if (boxUi.open || boxUi.page) return;

      const target = e.target as HTMLElement | null;
      const inField = Boolean(target?.closest('input, textarea, select'));

      // Escape state machine: Layer 5/6 -> Peek -> Field blur -> Clear selection
      if (e.key === 'Escape') {
        if (isPeeking) {
          e.preventDefault();
          e.stopPropagation();
          exitPeek();
          return;
        }
        if (inField && target instanceof HTMLElement) {
          e.preventDefault();
          target.blur();
          return;
        }
        if (selectedPos) {
          e.preventDefault();
          setSelectedPos(null);
        }
        return;
      }

      // Layout cycling: ⌥← / ⌥→
      if (e.altKey && !e.metaKey && !e.ctrlKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        const presets = ['trade', 'chart-focus', 'two-charts', 'scanner', 'pnl', 'options'];
        const idx = presets.indexOf(activePreset);
        const next = presets[(idx + (e.key === 'ArrowRight' ? 1 : presets.length - 1)) % presets.length]!;
        onSelectPreset(next);
        return;
      }

      if (!hotkeysEnabled || inField || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;

      const upper = e.key.toUpperCase();
      if (upper === 'Q' && e.shiftKey) {
        e.preventDefault();
        sizeInputRef.current?.focus();
        sizeInputRef.current?.select();
        return;
      }
      if (upper === 'B' && e.shiftKey) {
        e.preventDefault();
        setSide('buy');
        setOrderType('Limit');
        sizeInputRef.current?.focus();
        return;
      }
      if (upper === 'S' && e.shiftKey) {
        e.preventDefault();
        setSide('sell');
        setOrderType('Limit');
        sizeInputRef.current?.focus();
        return;
      }
      if (upper === 'L' && !e.shiftKey) {
        e.preventDefault();
        openLongAction();
        return;
      }
      if (upper === 'T' && !e.shiftKey) {
        e.preventDefault();
        openShortAction();
        return;
      }
      if (upper === 'B' && !e.shiftKey) {
        e.preventDefault();
        setSide('buy');
        sizeInputRef.current?.focus();
        return;
      }
      if (upper === 'S' && !e.shiftKey) {
        e.preventDefault();
        setSide('sell');
        sizeInputRef.current?.focus();
        return;
      }
      // F (trial default key) reaches "Close all positions" strictly through ACTIONS (⌘↵ only, never sends on press or hold)
      if (upper === 'F' && !e.shiftKey) {
        e.preventDefault();
        openFlattenAction();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    boxUi.open,
    boxUi.page,
    isPeeking,
    exitPeek,
    selectedPos,
    activePreset,
    onSelectPreset,
    hotkeysEnabled,
    openLongAction,
    openShortAction,
    openFlattenAction,
  ]);

  // Sync Persistent Bottom Key Bar context
  useEffect(() => {
    onKeyBar({
      context: isPeeking
        ? `PEEKING ${chartMarket.symbol} · Unlinked from ${ticketMarket.symbol} draft (${sizeText} ${sizeUnit === 'coin' ? ticketMarket.coin : 'USDC'})`
        : `${chartMarket.symbol} · ${hasDraft ? `Draft ${sizeText} ${sizeUnit === 'coin' ? ticketMarket.coin : 'USDC'}` : `${activePreset.replace('-', ' ')} · Linked`}`,
      peeking: isPeeking,
      enterLabel: isPeeking ? `Return to ${ticketMarket.coin} draft` : `Review ${side === 'buy' ? 'Buy' : 'Sell'} ${ticketMarket.coin}`,
      onEnter: isPeeking ? exitPeek : () => openTicketReview(),
      secondary: [
        { key: 'L / T', label: 'Long / Short (trial)', onClick: openLongAction },
        { key: '⇧Q', label: 'Size', onClick: () => sizeInputRef.current?.focus() },
        { key: 'F', label: 'Close all (trial)', onClick: openFlattenAction },
      ],
    });
  }, [
    onKeyBar,
    isPeeking,
    chartMarket.symbol,
    ticketMarket.symbol,
    ticketMarket.coin,
    sizeText,
    sizeUnit,
    hasDraft,
    activePreset,
    side,
    exitPeek,
    openTicketReview,
    openLongAction,
    openFlattenAction,
  ]);

  const hide = (s: string) => (privacy ? '••••' : s);
  const book = snap.books[chartMarket.symbol] ?? { asks: [], bids: [], spread: '0.1', spreadPct: '0.001' };
  const tape = snap.tape[chartMarket.symbol] ?? [];
  const candles = snap.candles[chartMarket.symbol] ?? [];
  const secondSymbol = chartMarket.symbol === 'ETH-PERP' ? 'BTC-PERP' : 'ETH-PERP';
  const secondMarket = marketForCoin(snap.markets, secondSymbol);

  const openPosMenu = (p: TerminalPosition, e: React.MouseEvent<HTMLElement>) => {
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    openPageMenu({ kind: 'position', symbol: p.symbol }, Math.min(r.left, window.innerWidth - 260), Math.max(8, r.top - 220));
  };

  const handleCloseHalf = (p: TerminalPosition, e: React.MouseEvent) => {
    e.stopPropagation();
    if (p.source === 'foundation') {
      openForm({ form: 'close', symbol: p.symbol, part: 'half' }, true);
    } else {
      // Never send on one click (M1): route through foundation review host
      const half = toFixedString(n(p.size) / 2n, 4);
      openForm({ form: 'trade', side: p.side === 'long' ? 'sell' : 'buy', coin: p.coin, amount: half, unit: 'coin' }, false);
    }
  };

  // Dynamically fit exact whole rows per side (zero half-cut edge rows, D4 book chrome = 48px <= 56px)
  const bookAsksRef = useRef<HTMLDivElement | null>(null);
  const [bookLevels, setBookLevels] = useState(() => (typeof window !== 'undefined' && window.innerHeight >= 820 ? 19 : 15));

  useEffect(() => {
    const el = bookAsksRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const h = Math.floor(el.getBoundingClientRect().height);
      if (h < 80) return;
      const targetRowH = window.innerWidth >= 1400 ? 19 : 18;
      const count = Math.max(8, Math.min(24, Math.floor(h / targetRowH)));
      setBookLevels((prev) => (prev === count ? prev : count));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [activePreset, bookTab]);

  const visibleAsks = book.asks.slice(0, bookLevels).reverse();
  const visibleBids = book.bids.slice(0, bookLevels);

  const applyPct = (pct: number) => {
    const avail = n(futuresFree);
    const px = n(ticketMarket.last);
    if (avail <= 0n || px <= 0n) return;
    const notional = (avail * BigInt(leverage) * BigInt(pct)) / 100n;
    if (sizeUnit === 'usdc') {
      setSizeText(toFixedString(notional, 2));
    } else {
      const qty = ratio(notional, px) ?? 0n;
      setSizeText(toFixedString(qty, Math.max(2, ticketMarket.sizeDecimals)));
    }
  };

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      {/* V8 Market Header Strip (32px <= 48px) */}
      <div data-bar="chrome" style={{ flexShrink: 0 }}>
        <div className="term-mkt-strip" data-bar="header" data-peeking={isPeeking} data-testid="term-market-strip">
          <div className="term-mkt-left">
            <button
              type="button"
              className="term-sym-picker"
              onClick={() => openBox()}
              title="Switch market (⌘K)"
              data-thing={`coin:${chartMarket.coin}`}
            >
              <span
                className="term-link-dot"
                style={{ background: isPeeking ? '#f2c14e' : LINK_COLORS[linkGroup] }}
                onClick={(e) => {
                  e.stopPropagation();
                  setLinkGroup((g) => (g + 1) % LINK_COLORS.length);
                }}
                title="Link colour group"
              />
              <span>{chartMarket.symbol}</span>
              <span style={{ fontSize: 11, color: 'var(--t-text-3)', fontWeight: 500 }}>PERP · {chartMarket.maxLeverage}x</span>
              <span style={{ fontSize: 11, color: 'var(--t-text-3)' }}>▾</span>
            </button>

            <span className="term-mark-price" data-bar-num="mark" data-flash={chartMarket.flash ?? undefined} data-testid="term-mark-price">
              {chartMarket.last}
            </span>

            <div className="term-stat-pair">
              <span className="term-stat-lbl">Oracle</span>
              <span className="term-stat-val">{chartMarket.oraclePrice}</span>
            </div>

            <div className="term-stat-pair">
              <span className="term-stat-lbl">24h</span>
              <span className={`term-stat-val ${n(chartMarket.changePct) >= 0n ? 't-up' : 't-down'}`}>
                {num.percent(chartMarket.changePct)}
              </span>
            </div>

            <div className="term-stat-pair">
              <span className="term-stat-lbl">24h Vol</span>
              <span className="term-stat-val">{fmtCompactUsd(chartMarket.volume24h)}</span>
            </div>

            <div className="term-stat-pair">
              <span className="term-stat-lbl">OI</span>
              <span className="term-stat-val">{fmtCompactUsd(chartMarket.openInterest)}</span>
            </div>

            <div className="term-stat-pair">
              <span className="term-stat-lbl">Funding</span>
              <span className={`term-stat-val ${n(chartMarket.fundingRate) >= 0n ? 't-up' : 't-down'}`}>
                {num.percent(chartMarket.fundingRate)} · {fmtCountdown(snap.fundingCountdownSec)}
              </span>
            </div>
          </div>

          {isPeeking ? (
            <div className="term-peek-pill" data-testid="term-peek-banner">
              <span>
                PEEKING {chartMarket.symbol} · Unlinked from {ticketMarket.symbol} draft ({sizeText}{' '}
                {sizeUnit === 'coin' ? ticketMarket.coin : 'USDC'})
              </span>
              <button type="button" onClick={exitPeek}>
                Esc return
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {/* Main Pro Desk Workspace */}
      <div className="term-workspace">
        <div
          className="term-desk-grid"
          style={activePreset === 'chart-focus' ? { gridTemplateColumns: 'minmax(760px, 1fr) 0px 292px' } : undefined}
        >
          {/* Left-Center: Chart + Positions/Account Blotter */}
          <div className="term-desk-left">
            <div className="term-chart-pane" data-peeking={isPeeking} data-testid="term-chart-pane">
              <div className="term-panel-bar">
                <div className="term-tabs">
                  {INTERVALS.map((iv) => (
                    <button key={iv} type="button" className="term-tab" data-active={interval === iv} onClick={() => setInterval(iv)}>
                      {iv}
                    </button>
                  ))}
                  <span className="term-vdiv" style={{ margin: '0 4px' }} />
                  <button type="button" className="term-tab" data-active={showEma} onClick={() => setShowEma((v) => !v)}>
                    EMA 18
                  </button>
                  <button type="button" className="term-tab" data-active={measure} onClick={() => setMeasure((v) => !v)}>
                    Measure
                  </button>
                  <button type="button" className="term-tab" onClick={() => openForm({ form: 'alert', coin: chartMarket.coin })}>
                    + Alert
                  </button>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  {isPeeking ? (
                    <span style={{ fontSize: 11, color: 'var(--t-amber)', fontFamily: 'var(--t-font-mono)' }}>Unlinked peek</span>
                  ) : null}
                  <button
                    type="button"
                    className="term-qbtn is-long"
                    onClick={openLongAction}
                    title="Long with futures (L is a trial default key)"
                  >
                    Long <span className="t-muted">L</span>
                  </button>
                  <button
                    type="button"
                    className="term-qbtn is-short"
                    onClick={openShortAction}
                    title="Short with futures (T is a trial default key)"
                  >
                    Short <span className="t-muted">T</span>
                  </button>
                </div>
              </div>

              {/* Preset-aware central canvas */}
              {activePreset === 'two-charts' ? (
                <div style={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
                  <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, borderRight: '1px solid var(--t-hairline)' }}>
                    <TerminalCandleChart
                      candles={candles}
                      markPrice={chartMarket.last}
                      decimals={chartMarket.tickDecimals}
                      showEma={showEma}
                      measure={measure}
                      lines={chartLines}
                    />
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
                    <div
                      style={{
                        height: 22,
                        padding: '0 8px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        fontSize: 11,
                        borderBottom: '1px solid var(--t-hairline)',
                      }}
                    >
                      <strong>Chart 2 · {secondMarket.symbol}</strong>
                      <span className="t-mono">{secondMarket.last}</span>
                    </div>
                    <TerminalCandleChart
                      candles={snap.candles[secondMarket.symbol] ?? candles}
                      markPrice={secondMarket.last}
                      decimals={secondMarket.tickDecimals}
                      showEma={showEma}
                    />
                  </div>
                </div>
              ) : activePreset === 'pnl' ? (
                <div style={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: '1.2fr 1fr' }}>
                  <div style={{ borderRight: '1px solid var(--t-hairline)', display: 'flex', flexDirection: 'column' }}>
                    <DailyPnlChart days={snap.dailyPnl} />
                  </div>
                  <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ fontSize: 12, fontWeight: 600 }}>Account P&amp;L Journal (14D)</div>
                    <div className="term-kv">
                      <span>Net 14D P&amp;L</span>
                      <strong className="t-up">+$2,195.82</strong>
                    </div>
                    <div className="term-kv">
                      <span>Win rate</span>
                      <strong>71.4% (10W / 4L)</strong>
                    </div>
                    <div className="term-kv">
                      <span>Best day</span>
                      <strong className="t-up">+$443.42</strong>
                    </div>
                    <div className="term-kv">
                      <span>Worst day</span>
                      <strong className="t-down">-$124.50</strong>
                    </div>
                    <div className="term-kv">
                      <span>If every stop hits</span>
                      <strong className="t-down">-$312.00</strong>
                    </div>
                    <div className="term-kv">
                      <span>If every target hits</span>
                      <strong className="t-up">+$1,480.00</strong>
                    </div>
                  </div>
                </div>
              ) : activePreset === 'options' ? (
                <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: 8 }}>
                  <div style={{ fontSize: 11.5, color: 'var(--t-text-2)', marginBottom: 6 }}>
                    BTC Options Chain (26 Dec 2026 · Read-only preview)
                  </div>
                  <table className="term-table">
                    <thead>
                      <tr>
                        <th>Call Bid</th>
                        <th>Call Ask</th>
                        <th>IV</th>
                        <th style={{ textAlign: 'center' }}>Strike</th>
                        <th>IV</th>
                        <th>Put Bid</th>
                        <th>Put Ask</th>
                      </tr>
                    </thead>
                    <tbody>
                      {['56000', '57500', '59000', '60500', '62000', '63500'].map((strike, i) => (
                        <tr key={strike}>
                          <td className="t-up">{(3420 - i * 540).toFixed(1)}</td>
                          <td className="t-up">{(3465 - i * 540).toFixed(1)}</td>
                          <td className="t-muted">{(54.2 - i * 1.1).toFixed(1)}%</td>
                          <td style={{ textAlign: 'center', fontWeight: 600 }}>{strike}</td>
                          <td className="t-muted">{(55.4 - i * 0.9).toFixed(1)}%</td>
                          <td className="t-down">{(410 + i * 590).toFixed(1)}</td>
                          <td className="t-down">{(448 + i * 590).toFixed(1)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : activePreset === 'scanner' ? (
                <div className="term-table-wrap">
                  <table className="term-table">
                    <thead>
                      <tr>
                        <th style={{ width: '18%' }}>Market</th>
                        <th style={{ width: '16%' }}>Mark</th>
                        <th style={{ width: '14%' }}>24h Chg</th>
                        <th style={{ width: '16%' }}>Funding</th>
                        <th style={{ width: '18%' }}>24h Vol</th>
                        <th style={{ width: '18%' }}>Signal</th>
                      </tr>
                    </thead>
                    <tbody>
                      {snap.markets.slice(0, 18).map((m) => (
                        <tr
                          key={m.symbol}
                          style={{ cursor: 'pointer' }}
                          onClick={() => navigate(`/trade/futures?symbol=${encodeURIComponent(m.symbol)}`)}
                        >
                          <td>
                            <strong>{m.symbol}</strong>
                          </td>
                          <td>{m.last}</td>
                          <td className={n(m.changePct) >= 0n ? 't-up' : 't-down'}>{num.percent(m.changePct)}</td>
                          <td className={n(m.fundingRate) >= 0n ? 't-up' : 't-down'}>{num.percent(m.fundingRate)}</td>
                          <td>{fmtCompactUsd(m.volume24h)}</td>
                          <td className="t-muted">
                            {n(m.changePct) > n('0.03') ? 'Momentum' : n(m.changePct) < n('-0.02') ? 'Oversold' : 'Range'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <TerminalCandleChart
                  candles={candles}
                  markPrice={chartMarket.last}
                  decimals={chartMarket.tickDecimals}
                  showEma={showEma}
                  measure={measure}
                  lines={chartLines}
                  barAttr="chart"
                />
              )}
            </div>

            {/* V5 / V6 / V7 Bottom Blotter + Account Margin-Health Strip (panel chrome = 50px <= 56px) */}
            <div className="term-blotter-pane" data-bar="positions" data-testid="term-blotter-pane">
              <div className="term-panel-bar">
                <div className="term-tabs">
                  <button
                    type="button"
                    className="term-tab"
                    data-active={blotterTab === 'positions'}
                    onClick={() => setBlotterTab('positions')}
                  >
                    Positions <span className="term-count-badge">{snap.positions.length}</span>
                  </button>
                  <button type="button" className="term-tab" data-active={blotterTab === 'orders'} onClick={() => setBlotterTab('orders')}>
                    Orders{' '}
                    <span className="term-count-badge" data-bar="orders-count" data-testid="term-orders-count">
                      {snap.orders.length}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="term-tab"
                    data-active={blotterTab === 'history'}
                    onClick={() => setBlotterTab('history')}
                  >
                    History
                  </button>
                  <button
                    type="button"
                    className="term-tab"
                    data-active={blotterTab === 'funding'}
                    onClick={() => setBlotterTab('funding')}
                  >
                    Funding
                  </button>
                  <button type="button" className="term-tab" data-active={blotterTab === 'calc'} onClick={() => setBlotterTab('calc')}>
                    Calc
                  </button>
                </div>

                <div className="term-health-strip" data-bar="margin" data-thing="balance:futures" data-testid="term-margin-health">
                  <span>
                    Eq <strong>{hide(num.money(toFixedString(perpEquity, 2)))}</strong>
                  </span>
                  <span>
                    Free <strong>{hide(num.money(futuresFree))}</strong>
                  </span>
                  <span>
                    Mgn <strong>{marginRatioPct.toFixed(1)}%</strong>
                  </span>
                  <span className={totalUpnl >= 0n ? 't-up' : 't-down'}>
                    uPnL <strong>{hide(num.moneyChange(toFixedString(totalUpnl, 2)))}</strong>
                  </span>
                  <button
                    type="button"
                    className="term-mini-btn is-danger"
                    onClick={openFlattenAction}
                    title="Close all positions review (F is a trial default key; confirm ⌘↵)"
                    data-testid="term-flatten-btn"
                  >
                    Flatten F
                  </button>
                </div>
              </div>

              {blotterTab === 'positions' ? (
                <div className="term-table-wrap">
                  <table className="term-table" data-testid="term-positions-table">
                    <thead>
                      <tr>
                        <th style={{ width: '14%' }}>Market</th>
                        <th style={{ width: '8.5%' }} className="is-left">
                          Side
                        </th>
                        <th style={{ width: '6.5%' }}>Size</th>
                        <th style={{ width: '10.5%' }}>Entry</th>
                        <th style={{ width: '10.5%' }}>Mark</th>
                        <th style={{ width: '19%' }}>uPnL (%)</th>
                        <th style={{ width: '9.5%' }}>Liq</th>
                        <th style={{ width: '10.5%' }}>Margin</th>
                        <th style={{ width: '11%' }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {snap.positions.map((p) => {
                        const up = n(p.unrealisedPnl) >= 0n;
                        return (
                          <tr
                            key={p.symbol}
                            data-bar-row="position"
                            data-thing={`position:${p.symbol}`}
                            data-position-symbol={p.symbol}
                            data-selected={selectedPos === p.symbol || undefined}
                            tabIndex={0}
                            onClick={() => setSelectedPos(p.symbol)}
                          >
                            <td>
                              <strong>{p.symbol}</strong>{' '}
                              <span className="t-muted" style={{ fontSize: 11 }}>
                                {Math.round(p.leverageBps / 10_000)}x
                              </span>
                            </td>
                            <td className="is-left">
                              <span className={`term-side-tag ${p.side === 'long' ? 'is-long' : 'is-short'}`}>
                                {p.side === 'long' ? 'LONG' : 'SHORT'}
                              </span>
                            </td>
                            <td data-bar-num="">{hide(p.size)}</td>
                            <td data-bar-num="">{p.entryPrice}</td>
                            <td data-bar-num="">{p.markPrice}</td>
                            <td data-bar-num="" className={up ? 't-up' : 't-down'}>
                              {hide(`${num.moneyChange(p.unrealisedPnl)} (${up ? '+' : ''}${p.pnlPct}%)`)}
                            </td>
                            <td data-bar-num="" className="t-warn">
                              {p.liquidationPrice}
                            </td>
                            <td data-bar-num="">{hide(`$${p.margin}`)}</td>
                            <td>
                              <div className="term-row-actions">
                                <button
                                  type="button"
                                  className="term-mini-btn"
                                  onClick={(e) => handleCloseHalf(p, e)}
                                  title={`Close half of ${p.symbol}`}
                                >
                                  50%
                                </button>
                                <button
                                  type="button"
                                  className="term-more-btn"
                                  aria-label={`Actions for ${p.symbol}`}
                                  data-pos-more={p.symbol}
                                  onClick={(e) => openPosMenu(p, e)}
                                >
                                  ⋯
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                      {snap.positions.length === 0 ? (
                        <tr>
                          <td colSpan={9} style={{ textAlign: 'center', color: 'var(--t-text-3)', height: 52 }}>
                            No open perpetual positions. Press B or S to stage an order.
                          </td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>
              ) : blotterTab === 'orders' ? (
                <div className="term-table-wrap">
                  <table className="term-table">
                    <thead>
                      <tr>
                        <th style={{ width: '16%' }}>Market</th>
                        <th style={{ width: '12%' }} className="is-left">
                          Side / Type
                        </th>
                        <th style={{ width: '14%' }}>Price</th>
                        <th style={{ width: '14%' }}>Size</th>
                        <th style={{ width: '12%' }}>Filled</th>
                        <th style={{ width: '14%' }}>Time</th>
                        <th style={{ width: '18%' }}>Cancel</th>
                      </tr>
                    </thead>
                    <tbody>
                      {snap.orders.map((o) => (
                        <tr key={o.id} data-thing={`order:${o.id}`}>
                          <td>
                            <strong>{o.symbol}</strong>
                          </td>
                          <td className="is-left">
                            <span className={`term-side-tag ${o.side === 'buy' ? 'is-long' : 'is-short'}`}>{o.side.toUpperCase()}</span>{' '}
                            <span className="t-muted">{o.type}</span>
                          </td>
                          <td>{o.price}</td>
                          <td>
                            {o.amount} {o.coin}
                          </td>
                          <td className="t-muted">{o.filled}</td>
                          <td className="t-muted">{o.time}</td>
                          <td>
                            <div className="term-row-actions">
                              <button
                                type="button"
                                className="term-mini-btn is-danger"
                                onClick={() => {
                                  cancelTerminalOrder(o.id);
                                  say('Order cancelled', `${o.side.toUpperCase()} ${o.amount} ${o.coin} @ ${o.price}`);
                                }}
                                title="Cancel this order immediately"
                              >
                                × Cancel
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : blotterTab === 'history' ? (
                <div className="term-table-wrap">
                  <table className="term-table">
                    <thead>
                      <tr>
                        <th>Time</th>
                        <th>Market</th>
                        <th>Side</th>
                        <th>Fill Price</th>
                        <th>Size</th>
                        <th>Fee</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td className="t-muted">11:14:02</td>
                        <td>BTC-PERP</td>
                        <td className="t-up">BUY</td>
                        <td>57,670.1</td>
                        <td>0.25 BTC</td>
                        <td className="t-muted">$5.04 Fee</td>
                      </tr>
                      <tr>
                        <td className="t-muted">10:38:45</td>
                        <td>ETH-PERP</td>
                        <td className="t-down">SELL</td>
                        <td>1,708.67</td>
                        <td>3.00 ETH</td>
                        <td className="t-muted">$1.79 Fee</td>
                      </tr>
                      <tr>
                        <td className="t-muted">09:22:19</td>
                        <td>SOL-PERP</td>
                        <td className="t-up">BUY</td>
                        <td>92.80</td>
                        <td>42.00 SOL</td>
                        <td className="t-muted">$1.36 Fee</td>
                      </tr>
                      <tr>
                        <td className="t-muted">08:45:10</td>
                        <td>HYPE-PERP</td>
                        <td className="t-up">BUY</td>
                        <td>27.120</td>
                        <td>180.0 HYPE</td>
                        <td className="t-muted">$1.71 Fee</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              ) : blotterTab === 'funding' ? (
                <div className="term-table-wrap">
                  <table className="term-table">
                    <thead>
                      <tr>
                        <th>Hour (UTC+8)</th>
                        <th>Market</th>
                        <th>Rate</th>
                        <th>Position</th>
                        <th>Payment</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td className="t-muted">12:00</td>
                        <td>BTC-PERP</td>
                        <td className="t-up">+0.0100%</td>
                        <td>0.25 Long</td>
                        <td className="t-down">-$1.47</td>
                      </tr>
                      <tr>
                        <td className="t-muted">12:00</td>
                        <td>ETH-PERP</td>
                        <td className="t-up">+0.0084%</td>
                        <td>3.00 Short</td>
                        <td className="t-up">+$0.42</td>
                      </tr>
                      <tr>
                        <td className="t-muted">11:00</td>
                        <td>SOL-PERP</td>
                        <td className="t-up">+0.0142%</td>
                        <td>42.0 Long</td>
                        <td className="t-down">-$0.57</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              ) : (
                <div style={{ padding: '8px 10px', display: 'flex', alignItems: 'center', gap: 14 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span className="t-muted">Entry</span>
                    <input
                      value={calcEntry}
                      onChange={(e) => setCalcEntry(e.target.value)}
                      className="term-input-box"
                      style={{ width: 90, height: 24, fontFamily: 'var(--t-font-mono)', fontSize: 12, color: 'var(--t-text-1)' }}
                    />
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span className="t-muted">Target</span>
                    <input
                      value={calcExit}
                      onChange={(e) => setCalcExit(e.target.value)}
                      className="term-input-box"
                      style={{ width: 90, height: 24, fontFamily: 'var(--t-font-mono)', fontSize: 12, color: 'var(--t-text-1)' }}
                    />
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span className="t-muted">Qty</span>
                    <input
                      value={calcQty}
                      onChange={(e) => setCalcQty(e.target.value)}
                      className="term-input-box"
                      style={{ width: 70, height: 24, fontFamily: 'var(--t-font-mono)', fontSize: 12, color: 'var(--t-text-1)' }}
                    />
                  </label>
                  <div className="t-mono" style={{ fontSize: 12 }}>
                    Est. P&amp;L:{' '}
                    <strong className={n(calcExit) >= n(calcEntry) ? 't-up' : 't-down'}>
                      {num.moneyChange(toFixedString(times(sub(n(calcExit), n(calcEntry)), n(calcQty)), 2))}
                    </strong>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Middle Column: V2 Order Book / V3 Recent Trades / DOM (chrome = 48px <= 56px) */}
          {activePreset !== 'chart-focus' ? (
            <div className="term-book-col" data-bar="book" data-testid="term-book-col">
              <div className="term-panel-bar">
                <div className="term-tabs">
                  <button type="button" className="term-tab" data-active={bookTab === 'book'} onClick={() => setBookTab('book')}>
                    Book
                  </button>
                  <button type="button" className="term-tab" data-active={bookTab === 'trades'} onClick={() => setBookTab('trades')}>
                    Trades
                  </button>
                  <button type="button" className="term-tab" data-active={bookTab === 'dom'} onClick={() => setBookTab('dom')}>
                    DOM
                  </button>
                </div>
                <span className="t-mono t-muted" style={{ fontSize: 11 }}>
                  {chartMarket.tickDecimals === 1 ? '0.1' : chartMarket.tickDecimals === 2 ? '0.01' : '0.001'}
                </span>
              </div>

              {bookTab === 'trades' ? (
                <>
                  <div className="term-book-head">
                    <span>Price</span>
                    <span>Size</span>
                    <span>Time</span>
                  </div>
                  <div className="term-table-wrap">
                    {tape.map((tr) => (
                      <div key={tr.id} className={`term-book-row ${tr.side === 'buy' ? 'is-bid' : 'is-ask'}`}>
                        <span>{tr.price}</span>
                        <span>{tr.size}</span>
                        <span className="t-muted">{tr.time}</span>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <div className="term-book-head">
                    <span>Price (USDC)</span>
                    <span>Size ({chartMarket.coin})</span>
                    <span>Total</span>
                  </div>
                  <div className="term-book-body">
                    <div ref={bookAsksRef} className="term-book-half is-asks" data-testid="term-book-asks">
                      {visibleAsks.map((lvl, idx) => (
                        <div
                          key={`a-${idx}`}
                          className="term-book-row is-ask"
                          data-bar-row="book"
                          data-bar-side="ask"
                          onClick={() => {
                            setOrderType('Limit');
                            setLimitPrice(lvl.price);
                          }}
                          title="Click to set limit price (never sends)"
                        >
                          <div className="term-book-depth" style={{ width: `${lvl.depthPct}%` }} />
                          <span data-bar-num="">{lvl.price}</span>
                          <span data-bar-num="">{lvl.size}</span>
                          <span data-bar-num="">{lvl.total}</span>
                        </div>
                      ))}
                    </div>

                    <div className="term-book-spread">
                      <span
                        className={`term-book-mid ${chartMarket.flash === 'down' ? 't-down' : 't-up'}`}
                        data-bar-num="mark"
                        data-testid="term-book-mid"
                      >
                        {chartMarket.last}
                      </span>
                      <span className="term-book-spread-meta">
                        Spr {book.spread} ({book.spreadPct}%)
                      </span>
                    </div>

                    <div className="term-book-half is-bids" data-testid="term-book-bids">
                      {visibleBids.map((lvl, idx) => (
                        <div
                          key={`b-${idx}`}
                          className="term-book-row is-bid"
                          data-bar-row="book"
                          data-bar-side="bid"
                          onClick={() => {
                            setOrderType('Limit');
                            setLimitPrice(lvl.price);
                          }}
                          title="Click to set limit price (never sends)"
                        >
                          <div className="term-book-depth" style={{ width: `${lvl.depthPct}%` }} />
                          <span data-bar-num="">{lvl.price}</span>
                          <span data-bar-num="">{lvl.size}</span>
                          <span data-bar-num="">{lvl.total}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          ) : null}

          {/* Right Column: V4 Docked Order Form (ZERO inner scroll, <= 300 / 320px wide) */}
          <div className="term-ticket-col" data-bar="ticket" data-locked-draft={isPeeking} data-testid="term-order-form">
            <div className="term-panel-bar">
              <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <span className="term-link-dot" style={{ background: LINK_COLORS[linkGroup] }} />
                <strong style={{ fontSize: 12 }} data-testid="term-ticket-symbol">
                  {ticketMarket.symbol}
                </strong>
                {isPeeking ? <span style={{ fontSize: 11, color: 'var(--t-emerald)', fontWeight: 500 }}>Draft locked</span> : null}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <button
                  type="button"
                  className="term-mini-btn"
                  onClick={() => setMarginMode((m) => (m === 'Cross' ? 'Isolated' : 'Cross'))}
                  title="Toggle Cross / Isolated"
                >
                  {marginMode}
                </button>
                <button
                  type="button"
                  className="term-mini-btn"
                  onClick={() => setLeverage((l) => (l >= 20 ? 3 : l === 3 ? 5 : l === 5 ? 10 : 20))}
                  title="Cycle leverage"
                >
                  {leverage}x
                </button>
              </div>
            </div>

            <div className="term-ticket-body">
              <div className="term-side-seg">
                <button type="button" className="term-side-btn is-long" data-active={side === 'buy'} onClick={() => setSide('buy')}>
                  Buy / Long
                </button>
                <button type="button" className="term-side-btn is-short" data-active={side === 'sell'} onClick={() => setSide('sell')}>
                  Sell / Short
                </button>
              </div>

              <div className="term-type-row">
                {(['Market', 'Limit', 'Stop', 'TWAP'] as const).map((ot) => (
                  <button
                    key={ot}
                    type="button"
                    className="term-tab"
                    data-active={orderType === ot}
                    onClick={() => {
                      setOrderType(ot);
                      if (ot === 'Limit' && !limitPrice) setLimitPrice(ticketMarket.last);
                    }}
                  >
                    {ot}
                  </button>
                ))}
              </div>

              {orderType !== 'Market' ? (
                <div className="term-field-group">
                  <div className="term-field-top">
                    <span>{orderType === 'Stop' ? 'Trigger price' : 'Limit price'}</span>
                    <button
                      type="button"
                      className="term-mini-btn"
                      style={{ height: 18, fontSize: 11 }}
                      onClick={() => setLimitPrice(ticketMarket.last)}
                    >
                      Mid {ticketMarket.last}
                    </button>
                  </div>
                  <div className="term-input-box">
                    <input
                      data-bar-num=""
                      aria-label="Order price"
                      inputMode="decimal"
                      placeholder={ticketMarket.last}
                      value={limitPrice}
                      onChange={(e) => /^\d*\.?\d*$/.test(e.target.value) && setLimitPrice(e.target.value)}
                    />
                    <span className="t-mono t-muted" style={{ fontSize: 11 }}>
                      USDC
                    </span>
                  </div>
                </div>
              ) : (
                <div className="term-kv" style={{ padding: '2px 0' }}>
                  <span>Est. execution price</span>
                  <strong data-bar-num="">{ticketMarket.last} USDC</strong>
                </div>
              )}

              <div className="term-field-group">
                <div className="term-field-top">
                  <span>Size ({sizeUnit === 'coin' ? ticketMarket.coin : 'USDC'})</span>
                  <span className="t-mono">Avail {hide(num.money(futuresFree))}</span>
                </div>
                <div className="term-input-box">
                  <input
                    ref={sizeInputRef}
                    data-bar-num=""
                    data-testid="term-size-input"
                    aria-label={`Order size in ${sizeUnit === 'coin' ? ticketMarket.coin : 'USDC'}`}
                    inputMode="decimal"
                    placeholder="0.00"
                    value={sizeText}
                    onChange={(e) => /^\d*\.?\d*$/.test(e.target.value) && setSizeText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        openTicketReview();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="term-unit-toggle"
                    onClick={() => setSizeUnit((u) => (u === 'coin' ? 'usdc' : 'coin'))}
                    title="Switch size unit between coin and USDC"
                  >
                    {sizeUnit === 'coin' ? ticketMarket.coin : 'USDC'}
                  </button>
                </div>
                <div className="term-pct-row">
                  {[25, 50, 75, 100].map((pct) => (
                    <button key={pct} type="button" className="term-pct-btn" onClick={() => applyPct(pct)}>
                      {pct}%
                    </button>
                  ))}
                </div>
              </div>

              {/* Compact TP / SL entry (always visible, zero scroll!) */}
              <div className="term-tpsl-grid">
                <div className="term-field-group">
                  <div className="term-field-top">
                    <span>Take profit</span>
                  </div>
                  <div className="term-input-box" style={{ height: 26 }}>
                    <input
                      data-bar-num=""
                      aria-label="Take profit"
                      inputMode="decimal"
                      placeholder="Optional"
                      value={tpPrice}
                      onChange={(e) => /^\d*\.?\d*$/.test(e.target.value) && setTpPrice(e.target.value)}
                      style={{ fontSize: 12 }}
                    />
                  </div>
                </div>
                <div className="term-field-group">
                  <div className="term-field-top">
                    <span>Stop loss</span>
                  </div>
                  <div className="term-input-box" style={{ height: 26 }}>
                    <input
                      data-bar-num=""
                      aria-label="Stop loss"
                      inputMode="decimal"
                      placeholder="Optional"
                      value={slPrice}
                      onChange={(e) => /^\d*\.?\d*$/.test(e.target.value) && setSlPrice(e.target.value)}
                      style={{ fontSize: 12 }}
                    />
                  </div>
                </div>
              </div>

              <div className="term-opts-row">
                <label className="term-check">
                  <input type="checkbox" checked={reduceOnly} onChange={(e) => setReduceOnly(e.target.checked)} />
                  Reduce-only
                </label>
                <label className="term-check">
                  <input type="checkbox" checked={postOnly} onChange={(e) => setPostOnly(e.target.checked)} />
                  Post-only
                </label>
                <button
                  type="button"
                  className="term-mini-btn"
                  style={{ height: 19 }}
                  onClick={() => setTif((t) => (t === 'GTC' ? 'IOC' : 'GTC'))}
                >
                  {tif}
                </button>
              </div>

              <div className="term-risk-list" data-testid="term-risk-summary">
                <div className="term-kv">
                  <span>Margin</span>
                  <strong
                    data-bar-num=""
                    className={resolvedCoinSize && estMarginLine ? undefined : 't-muted'}
                    data-testid="term-margin-req"
                  >
                    {resolvedCoinSize && estMarginLine ? estMarginLine.value.replace(/, estimate on demo data$/, '') : 'Type a size'}
                  </strong>
                </div>
                <div className="term-kv">
                  <span>Liquidation</span>
                  <strong data-bar-num="" className={resolvedCoinSize && estLiqLine ? 't-warn' : 't-muted'} data-testid="term-est-liq">
                    {resolvedCoinSize && estLiqLine ? estLiqLine.value.replace(/, estimate on demo data$/, '') : 'Type a size'}
                  </strong>
                </div>
                <div className="term-kv">
                  <span>Fee</span>
                  <strong data-bar-num="" className={resolvedCoinSize && estFeeLine ? undefined : 't-muted'} data-testid="term-est-fee">
                    {resolvedCoinSize && estFeeLine ? estFeeLine.value.replace(/, estimate on demo data$/, '') : 'Type a size'}
                  </strong>
                </div>
                {resolvedCoinSize && effectLine ? (
                  <div className="term-kv">
                    <span>{effectLine.label}</span>
                    <strong className={effectLine.tone === 'warn' ? 't-warn' : 't-up'}>{effectLine.value}</strong>
                  </div>
                ) : null}
                <div style={{ fontSize: 11, color: 'var(--t-text-3)', paddingTop: 1 }}>Estimate on demo data</div>
              </div>

              {/* Primary Review CTA — NEVER sends directly (M1) */}
              <button
                type="button"
                className={`term-submit-btn ${side === 'sell' ? 'is-short' : ''}`}
                onClick={() => openTicketReview()}
                data-testid="term-review-btn"
              >
                <span>
                  Review {side === 'buy' ? 'Buy / Long' : 'Sell / Short'} {ticketMarket.coin}
                </span>
                <span className="term-kbd">↵</span>
              </button>

              {/* Lower-column Account Risk & Quick Move (fills 1440×900 cleanly with zero void) */}
              <div className="term-acct-mini">
                <div className="term-kv">
                  <span>Perp equity</span>
                  <strong data-bar-num="">{hide(num.money(toFixedString(perpEquity, 2)))}</strong>
                </div>
                <div className="term-kv">
                  <span>Cross margin ratio</span>
                  <strong data-bar-num="" className={marginRatioPct > 50 ? 't-warn' : 't-up'}>
                    {marginRatioPct.toFixed(1)}%
                  </strong>
                </div>
                <div className="term-kv">
                  <span>Daily loss limit</span>
                  <strong className="t-muted">$0 / $1,500</strong>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5, marginTop: 3 }}>
                  <button
                    type="button"
                    className="term-mini-btn"
                    style={{ height: 24 }}
                    onClick={() => openForm({ form: 'move', from: 'spot' })}
                  >
                    Move USDC
                  </button>
                  <button
                    type="button"
                    className="term-mini-btn"
                    style={{ height: 24 }}
                    onClick={() => openForm({ form: 'deposit', method: 'bank' })}
                  >
                    Deposit
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
