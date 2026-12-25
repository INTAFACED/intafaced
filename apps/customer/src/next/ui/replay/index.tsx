/**
 * Both futures: live the most expensive ten minutes of a trader's day twice.
 * - Stage 1 (T0, ending hidden): Mac embeds our real Summit <Desktop> wired to an isolated replayPlug;
 *   Phone renders the pre-T0 candle chart + mobile one-decision ticket with one Review.
 * - Stage 2 & 3: both versions run through the exact same market in 10 seconds, then reconcile
 *   every dollar of the difference down to the cent, with 1-click Try Again & Identical Proof.
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { cmp, mul } from '../../base/dec';
import type { ProductProps } from '../../base/house';
import { useLive } from '../../base/use-live';
import type { Live } from '../../plug';
import type { Book as BorrowedBook, CopyNow } from '../../plug/copy';
import type { ReplayDecision, ReplayRunResult, ReplayScenarioPublic, ReplayScenarioSummary } from '../../plug/replay';
import { T0CandleChart } from './charts';
import { coinOf, deltaTone, px, quantity, signedUsd, usd, utcClock } from './format';
import { MobileTicket } from './mobile-ticket';
import { OutcomeView } from './outcome';
import { createReplayPlug } from './replay-plug';
import './replay.css';

const Desktop = lazy(() => import('../desk'));

const ADDRESS_RE = /^0x[a-f0-9]{40}$/i;
const EMPTY_BOOKS: readonly BorrowedBook[] = [];
const NO_BOOKS_SNAP = { is: 'known', value: EMPTY_BOOKS, at: 0 } as const;
const NO_BOOKS: Live<readonly BorrowedBook[]> = {
  read: () => NO_BOOKS_SNAP,
  watch: () => () => undefined,
};
const NO_COPY_SNAP = { is: 'known', value: { at: 'none' }, at: 0 } as const;
const NO_COPY: Live<CopyNow> = {
  read: () => NO_COPY_SNAP,
  watch: () => () => undefined,
};

function shortAddr(addr: string): string {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

export default function ReplayPage({ plug, leave, small }: ProductProps & { readonly small: boolean }) {
  const replay = plug.replay;
  const booksState = useLive(plug.copy?.books ?? NO_BOOKS);
  const copyState = useLive(plug.copy?.now ?? NO_COPY);
  const books = 'value' in booksState ? booksState.value : EMPTY_BOOKS;
  const copiedAddress = useMemo(() => {
    if (!('value' in copyState)) return null;
    const now = copyState.value;
    if (now.at === 'copied' && now.made.address) return now.made.address;
    if (now.at === 'read' && now.found.address) return now.found.address;
    return null;
  }, [copyState]);
  const copiedAddressRef = useRef<string | null>(null);
  copiedAddressRef.current = copiedAddress;

  const [summaries, setSummaries] = useState<readonly ReplayScenarioSummary[]>([]);
  const [scenario, setScenario] = useState<ReplayScenarioPublic | null>(null);
  const [selectedSymbol, setSelectedSymbol] = useState<string>('BTC-PERP');
  const [result, setResult] = useState<ReplayRunResult | null>(null);
  const [lastDecision, setLastDecision] = useState<ReplayDecision>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [lookingUp, setLookingUp] = useState<boolean>(false);
  const [running, setRunning] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [addrWarn, setAddrWarn] = useState<string>('');
  const [gapsOpen, setGapsOpen] = useState<boolean>(false);
  const [bookCursor, setBookCursor] = useState<number>(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const selectedByVisitor = useRef(false);
  const sending = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (root.current) root.current.scrollTop = 0;
  }, [result, scenario]);

  const loadScenario = useCallback(
    async (scenarioId: string) => {
      if (!replay || sending.current || lookingUp) return;
      selectedByVisitor.current = true;
      setLoading(true);
      setError('');
      setResult(null);
      setGapsOpen(false);
      const res = await replay.scenario(scenarioId);
      setLoading(false);
      if (!res.ok) {
        setError(res.words);
        return;
      }
      setScenario(res.value);
      setSelectedSymbol(res.value.primaryMarket);
    },
    [replay, lookingUp],
  );

  // Initial load: fetch starter scenarios and open the first one immediately (or auto-load a copied address when opened from Home's copied book).
  useEffect(() => {
    if (!replay) {
      setLoading(false);
      setError('Ten-minute replay is unavailable right now.');
      return;
    }
    let autoCopied = false;
    try {
      if (sessionStorage.getItem('intafaced.replay.autoCopied') === '1') {
        sessionStorage.removeItem('intafaced.replay.autoCopied');
        autoCopied = true;
      }
    } catch {
      // storage unavailable
    }
    let alive = true;
    void (async () => {
      const list = await replay.scenarios();
      if (!alive) return;
      if (list.ok) setSummaries(list.value);
      if (selectedByVisitor.current) return;

      const initialCopied = copiedAddressRef.current;
      if (autoCopied && initialCopied) {
        setLookingUp(true);
        const from = await replay.fromAddress({ address: initialCopied });
        if (!alive || selectedByVisitor.current) return;
        setLookingUp(false);
        setLoading(false);
        if (!from.ok) setError(from.words);
        else if (!from.value.ok) setError(from.value.words);
        else {
          setScenario(from.value.scenario);
          setSelectedSymbol(from.value.scenario.primaryMarket);
        }
        return;
      }

      if (!list.ok) {
        setLoading(false);
        setError(list.words);
        return;
      }
      const first = list.value[0];
      if (!first) {
        setLoading(false);
        setError('No recorded ten-minute scenarios are available.');
        return;
      }
      const loaded = await replay.scenario(first.id);
      if (!alive || selectedByVisitor.current) return;
      setLoading(false);
      if (!loaded.ok) {
        setError(loaded.words);
        return;
      }
      setScenario(loaded.value);
      setSelectedSymbol(loaded.value.primaryMarket);
    })();
    return () => {
      alive = false;
    };
  }, [replay]);

  const runDecision = useCallback(
    async (decisionB: ReplayDecision, decisionA: ReplayDecision = null) => {
      if (!replay || !scenario) return { ok: false as const, words: 'No replay scenario is loaded.' };
      if (loading || lookingUp) return { ok: false as const, words: 'Wait for the new replay to load.' };
      if (sending.current) return { ok: false as const, words: 'A replay run is already in progress.' };
      sending.current = true;
      setRunning(true);
      setError('');
      const res = await replay
        .run({ scenarioId: scenario.id, decisionB, decisionA })
        .catch(() => ({ ok: false as const, words: 'The replay did not finish. Try again.' }))
        .finally(() => {
          sending.current = false;
          setRunning(false);
        });
      if (!res.ok) {
        setError(res.words);
        return { ok: false as const, words: res.words };
      }
      if (res.value.scenarioId !== scenario.id) {
        const words = 'This receipt belongs to a different replay. Load the trader again.';
        setError(words);
        return { ok: false as const, words };
      }
      setLastDecision(decisionB);
      setResult(res.value);
      return { ok: true as const };
    },
    [replay, scenario, loading, lookingUp],
  );

  const loadFromAddress = useCallback(
    async (raw: string) => {
      if (!replay || lookingUp || sending.current) return;
      const trimmed = raw.trim();
      if (!ADDRESS_RE.test(trimmed)) {
        setAddrWarn('Use only a public 0x address (42 characters). Never paste a private key or recovery words.');
        return;
      }
      setAddrWarn('');
      setError('');
      selectedByVisitor.current = true;
      setLoading(false);
      setLookingUp(true);
      const res = await replay.fromAddress({ address: trimmed });
      setLookingUp(false);
      if (!res.ok) {
        setError(res.words);
        return;
      }
      if (!res.value.ok) {
        setError(res.value.words);
        return;
      }
      setResult(null);
      setGapsOpen(false);
      setScenario(res.value.scenario);
      setSelectedSymbol(res.value.scenario.primaryMarket);
    },
    [replay, lookingUp],
  );

  const loadActiveTrader = useCallback(async () => {
    if (!replay || lookingUp || sending.current || books.length === 0) return;
    selectedByVisitor.current = true;
    setLoading(false);
    setAddrWarn('');
    setError('');
    setLookingUp(true);
    // Try active borrowed books starting at cursor so clicking again cycles to another trader
    let lastWords = 'Could not load a recent losing ten-minute window from active traders right now.';
    for (let attempt = 0; attempt < Math.min(books.length, 4); attempt += 1) {
      const idx = (bookCursor + attempt) % books.length;
      const pick = books[idx];
      if (!pick) continue;
      const res = await replay.fromAddress({ book: pick.id });
      if (res.ok && res.value.ok) {
        setBookCursor((idx + 1) % books.length);
        setLookingUp(false);
        setResult(null);
        setGapsOpen(false);
        setScenario(res.value.scenario);
        setSelectedSymbol(res.value.scenario.primaryMarket);
        return;
      }
      if (!res.ok) lastWords = res.words;
      else if (!res.value.ok) lastWords = res.value.words;
    }
    setLookingUp(false);
    setError(lastWords);
  }, [replay, lookingUp, books, bookCursor]);

  const handlePasteAddress = (text: string) => {
    const el = inputRef.current;
    if (!el) return;
    el.value = '';
    const trimmed = text.trim();
    if (!ADDRESS_RE.test(trimmed)) {
      setAddrWarn('Use only a public 0x address (42 characters). Never paste a private key or recovery words.');
      return;
    }
    setAddrWarn('');
    el.value = trimmed;
    void loadFromAddress(trimmed);
  };

  // Isolated Plug for our real Summit <Desktop> on Mac — never touches the user's real plug!
  const replayPlug = useMemo(() => {
    if (!scenario) return null;
    return createReplayPlug({
      scenario,
      onDecision: (decision) => runDecision(decision, null),
    });
  }, [scenario, runDecision]);

  const deskAt = useMemo(() => (scenario ? { room: 'desk' as const, market: selectedSymbol } : undefined), [scenario, selectedSymbol]);
  const handleDeskHere = useCallback((v: { readonly market?: string }) => {
    if (v.market) setSelectedSymbol(v.market);
  }, []);
  const handleDeskLeave = useCallback((to: Parameters<NonNullable<ProductProps['leave']>>[0]) => leave?.(to), [leave]);

  const activePosition = useMemo(() => scenario?.positions.find((p) => p.symbol === selectedSymbol) ?? null, [scenario, selectedSymbol]);
  const activeMarket = useMemo(
    () => scenario?.markets.find((m) => m.symbol === selectedSymbol) ?? scenario?.markets[0] ?? null,
    [scenario, selectedSymbol],
  );
  const activeLead = useMemo(
    () => scenario?.leadCandles.find((s) => s.symbol === selectedSymbol)?.candles ?? [],
    [scenario, selectedSymbol],
  );

  return (
    <div ref={root} className={`rp-root ${small ? 'rp-phone' : 'rp-mac'}`}>
      {/* Top bar: Home back, title, public 0x address paste, active trader & starter scenario switcher */}
      <header className="rp-topbar">
        <div className="rp-brand-row">
          <button type="button" className="rp-back" onClick={() => leave?.({ room: 'home' })} aria-label="Back to Home">
            ← Home
          </button>
          <h1 className="rp-title">Both futures</h1>
          <span className="rp-iso-pill" title="Runs on isolated in-memory engines; never touches your account">
            Simulation · Account untouched
          </span>
        </div>

        <form
          className="rp-addr-form"
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            void loadFromAddress(inputRef.current?.value ?? '');
          }}
        >
          <input
            ref={inputRef}
            className="rp-addr-input"
            aria-label="Paste any public Hyperliquid 0x address"
            placeholder="Paste public 0x address…"
            disabled={lookingUp || running || summaries.length === 0}
            autoCorrect="off"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            onPaste={(e) => {
              e.preventDefault();
              handlePasteAddress(e.clipboardData.getData('text/plain'));
            }}
            onDrop={(e) => {
              e.preventDefault();
              handlePasteAddress(e.dataTransfer.getData('text/plain'));
            }}
            onChange={(e) => {
              const v = e.target.value;
              if (v && !/^(?:0|0x[0-9a-f]{0,40})$/i.test(v)) handlePasteAddress(v);
              else setAddrWarn('');
            }}
          />
          <button type="submit" className="rp-btn rp-btn-accent" disabled={lookingUp || running || summaries.length === 0}>
            {lookingUp ? 'Finding…' : 'Load trader'}
          </button>
        </form>

        <div className="rp-pills">
          {summaries.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`rp-pill ${scenario?.id === s.id ? 'on' : ''}`}
              disabled={loading || lookingUp || running}
              onClick={() => void loadScenario(s.id)}
            >
              {s.title}
            </button>
          ))}
          {books.length > 0 && summaries.length > 0 ? (
            <button
              type="button"
              className={`rp-pill ${scenario?.source === 'borrowed' ? 'on' : ''}`}
              disabled={lookingUp || running}
              onClick={() => void loadActiveTrader()}
            >
              Active trader
            </button>
          ) : null}
          {copiedAddress && summaries.length > 0 ? (
            <button
              type="button"
              className={`rp-pill ${scenario?.address?.toLowerCase() === copiedAddress.toLowerCase() ? 'on' : ''}`}
              disabled={lookingUp || running}
              onClick={() => void loadFromAddress(copiedAddress)}
            >
              Copied {shortAddr(copiedAddress)}
            </button>
          ) : null}
        </div>
      </header>

      {/* Validation / network notices */}
      {addrWarn ? (
        <div className="rp-banner rp-banner-warn" role="alert">
          {addrWarn}
        </div>
      ) : null}
      {error ? (
        <div className="rp-banner rp-banner-err" role="alert">
          <span>
            {error} {scenario && <>Still showing {scenario.title}.</>}
          </span>
          <button type="button" className="rp-link" onClick={() => setError('')}>
            Dismiss
          </button>
        </div>
      ) : null}

      {/* Main body */}
      {lookingUp || loading ? (
        <div className="rp-empty" role="status">
          {lookingUp ? (
            <div className="rp-loading">
              <strong>Finding the worst ten minutes…</strong>
              <p>Checking positions, fills and one-minute prices across the trader’s markets.</p>
              <span className="rp-dim">
                You’ll start with the positions they held then. Hold or change one decision. Later trades stay out of both runs.
              </span>
            </div>
          ) : (
            'Loading recorded market minutes…'
          )}
        </div>
      ) : scenario && result ? (
        <main className="rp-main-scroll">
          <OutcomeView
            scenario={scenario}
            result={result}
            lastDecision={lastDecision}
            running={running}
            onTryAgain={() => setResult(null)}
            onProveIdentical={() => void runDecision(lastDecision, lastDecision)}
          />
        </main>
      ) : scenario && !small && replayPlug ? (
        <>
          {/* Compact T0 Briefing Strip above real Summit Desk on Mac — ending is hidden */}
          <div className="rp-brief">
            <div className="rp-brief-main">
              <span className="rp-hidden-badge">Next 10 minutes hidden</span>
              <strong className="rp-brief-title">{scenario.title}</strong>
              <span className="rp-dim">{scenario.subtitle}</span>
              {scenario.source !== 'recorded' && (
                <span className="rp-dim">Entry, open P&amp;L, leverage and liquidation are estimates.</span>
              )}
            </div>

            <div className="rp-brief-stats">
              {[...scenario.positions]
                .sort((a, b) => {
                  if (a.symbol === scenario.primaryMarket && b.symbol !== scenario.primaryMarket) return -1;
                  if (b.symbol === scenario.primaryMarket && a.symbol !== scenario.primaryMarket) return 1;
                  return cmp(mul(b.size, b.markPrice, 'half-up'), mul(a.size, a.markPrice, 'half-up'));
                })
                .slice(0, 2)
                .map((p) => (
                  <span key={p.symbol} className="rp-pos-chip">
                    <b className={p.side === 'long' ? 'up' : 'down'}>
                      {p.side.toUpperCase()} {quantity(p.size)} {coinOf(p.symbol)}
                    </b>
                    <span>
                      {p.leverage}× {p.marginMode}
                    </span>
                    <span>Entry {px(p.entryPrice)}</span>
                    <span>Mark {px(p.markPrice)}</span>
                    <span className="risk">Est. liq {p.liquidationPrice ? px(p.liquidationPrice) : 'unknown'}</span>
                  </span>
                ))}
              {scenario.positions.length > 2 ? (
                <span className="rp-pos-chip rp-dim">+{scenario.positions.length - 2} more in Positions below</span>
              ) : null}
              <span className="rp-eq-chip">
                {scenario.source === 'recorded' ? 'Scenario equity' : 'Estimated equity'} <b>{usd(scenario.startEquity)}</b> · Simulated
                free <b>{usd(scenario.free)}</b>
              </span>
            </div>

            <div className="rp-brief-actions">
              <span className="rp-hint">
                Change one decision. Race it against holding for ten minutes in ten seconds.
                {scenario.source !== 'recorded' ? ' Neither side copies later trades.' : ''} Simulated spread, unlimited depth and assumed
                high/low order.
              </span>
              <div className="rp-brief-btns">
                {scenario.gaps.length > 0 ? (
                  <button type="button" className="rp-link" onClick={() => setGapsOpen((v) => !v)}>
                    {gapsOpen ? 'Hide data notes' : `What public data can’t show (${scenario.gaps.length})`}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="rp-btn rp-btn-quiet"
                  disabled={running}
                  onClick={() => void runDecision(null, null)}
                  title="Prove two identical decisions end in identical receipts"
                >
                  {running ? 'Running…' : 'Prove identical'}
                </button>
              </div>
            </div>
          </div>

          {gapsOpen && scenario.gaps.length > 0 ? (
            <div className="rp-gaps-inline" role="note">
              <ul>
                {scenario.gaps.map((g, i) => (
                  <li key={i}>{g}</li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="rp-desk-host" aria-label="Real Summit Desk at T0">
            <Suspense fallback={<div className="rp-empty">Opening the desk…</div>}>
              <Desktop
                key={scenario.id}
                plug={replayPlug}
                version={1}
                bolder={false}
                at={deskAt}
                here={handleDeskHere}
                leave={handleDeskLeave}
              />
            </Suspense>
          </div>
        </>
      ) : scenario ? (
        <main className="rp-main-scroll rp-phone-t0">
          {/* Phone T0 Briefing scrolls naturally with the chart and ticket so nothing ever traps the viewport */}
          <div className="rp-brief rp-brief-phone">
            <span className="rp-m-note">
              Change one decision. Race it against holding for ten minutes in ten seconds.
              {scenario.source !== 'recorded' ? ' Neither side copies later trades.' : ''}
            </span>
            <div className="rp-brief-main">
              <span className="rp-hidden-badge">Next 10 minutes hidden</span>
              <strong className="rp-brief-title">{scenario.title}</strong>
            </div>
            <div className="rp-brief-stats">
              <span className="rp-dim">{scenario.subtitle}</span>
              {scenario.source !== 'recorded' && (
                <span className="rp-dim">Entry, open P&amp;L, leverage and liquidation are estimates.</span>
              )}
              <span className="rp-eq-chip">
                {scenario.source === 'recorded' ? 'Scenario equity' : 'Estimated equity'} <b>{usd(scenario.startEquity)}</b> · Simulated
                free <b>{usd(scenario.free)}</b>
              </span>
            </div>
            <div className="rp-brief-actions">
              <div className="rp-brief-btns">
                {scenario.gaps.length > 0 ? (
                  <button type="button" className="rp-link" onClick={() => setGapsOpen((v) => !v)}>
                    {gapsOpen ? 'Hide data notes' : `What public data can’t show (${scenario.gaps.length})`}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="rp-btn rp-btn-quiet"
                  disabled={running}
                  onClick={() => void runDecision(null, null)}
                  title="Prove two identical decisions end in identical receipts"
                >
                  {running ? 'Running…' : 'Prove identical'}
                </button>
              </div>
            </div>
          </div>

          {gapsOpen && scenario.gaps.length > 0 ? (
            <div className="rp-gaps-inline rp-gaps-card" role="note">
              <ul>
                {scenario.gaps.map((g, i) => (
                  <li key={i}>{g}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {scenario.markets.length > 1 ? (
            <div className="rp-mkt-tabs">
              {scenario.markets.map((m) => (
                <button
                  key={m.symbol}
                  type="button"
                  className={`rp-mkt-pill ${selectedSymbol === m.symbol ? 'on' : ''}`}
                  onClick={() => setSelectedSymbol(m.symbol)}
                >
                  {m.coin}
                </button>
              ))}
            </div>
          ) : null}

          {activeMarket ? (
            <T0CandleChart
              symbol={activeMarket.symbol}
              leadCandles={activeLead}
              position={activePosition}
              markPrice={activeMarket.markPrice}
              startMs={scenario.startMs}
            />
          ) : null}

          {/* Selected position (or all open positions if >1) at T0 */}
          <div className="rp-phone-positions">
            {(activePosition ? [activePosition] : scenario.positions.slice(0, 2)).map((p) => (
              <div key={p.symbol} className="rp-phone-pos">
                <div className="rp-phone-pos-top">
                  <strong className={p.side === 'long' ? 'up' : 'down'}>
                    {p.side.toUpperCase()} {quantity(p.size)} {coinOf(p.symbol)}
                  </strong>
                  <span className="rp-dim">
                    {p.leverage}× {p.marginMode} · {utcClock(scenario.startMs)} UTC
                  </span>
                </div>
                <div className="rp-phone-pos-grid">
                  <div>
                    <span>Entry</span>
                    <b>{px(p.entryPrice)}</b>
                  </div>
                  <div>
                    <span>Mark</span>
                    <b>{px(p.markPrice)}</b>
                  </div>
                  <div>
                    <span>Est. liq</span>
                    <b className="risk">{p.liquidationPrice ? px(p.liquidationPrice) : 'Unknown'}</b>
                  </div>
                  <div>
                    <span>Open P&L</span>
                    <b className={deltaTone(p.unrealisedPnl)}>{signedUsd(p.unrealisedPnl)}</b>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <MobileTicket
            key={`${scenario.id}:${selectedSymbol}`}
            scenario={scenario}
            selectedSymbol={selectedSymbol}
            running={running}
            onSelectSymbol={setSelectedSymbol}
            onRun={(d) => void runDecision(d, null)}
          />
        </main>
      ) : null}
    </div>
  );
}
