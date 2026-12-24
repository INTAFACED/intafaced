import { useContext, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import { cmp } from '../../base/dec.ts';
import type { Plug, Position } from '../../plug.ts';
import { pct, Face, HouseIs, cash, hour, many, marketsBy, priced, tone, useKnown, useOpen, usePlug } from '../columns/kit.tsx';
import { baseOf, coinOf } from '../columns/trail.ts';
import { ifAll, readNow } from '../sheet/rows.ts';
import { toldOf } from '../glass/stage-told.ts';
import { leadsTo } from '../glass/asked.tsx';
import { Risk, Stop } from './risk.tsx';
import { showLine, type First } from './entry.ts';

type Pane = ComponentType<{ className?: string; label: string; children: ReactNode }>;
const percent = (n: number) => (n < 0 ? '−' : n > 0 ? '+' : '') + Math.abs(n) + '%';

export function AccountView({ first, Pane, phone = false }: { first: First; Pane: Pane; phone?: boolean }) {
  const plug = usePlug();
  const state = first.book ? null : first.now;
  const found = state?.at === 'read' || (state?.at === 'copied' && !first.copied) ? state.found : null;
  const read = useMemo(() => (found ? first.copy?.view(plug, found) : null), [first.copy, plug, found]);
  if (state?.at === 'copied' && !first.copied && !read && !first.book)
    return (
      <div className="ft-first ft-book">
        <Pane label="Reading account">
          <p role="status">Reading your practice account…</p>
          <button type="button" className="ft-link" onClick={first.leave}>
            Home
          </button>
        </Pane>
      </div>
    );
  return <Book first={first} source={first.book?.plug ?? read ?? plug} Pane={Pane} phone={phone} />;
}

function Bend({ source, move, set }: { source: Plug; move: number; set: (n: number) => void }) {
  const ps = useKnown(source.positions),
    held = useKnown(source.holdings);
  const points = useMemo(() => {
    if (!ps || !held) return [];
    const now = readNow(source);
    return Array.from({ length: 41 }, (_, i) => ifAll(source, now, (i - 20) / 100).change);
  }, [source, ps, held]);
  const peak = Math.max(1, ...points.map((v) => Math.abs(v)));
  const y = (v: number) => 53 - (44 * v) / peak;
  const along = (i: number) => i * 15;
  const position = (v: number) => Math.max(-20, Math.min(20, Math.round(v)));
  const path = points.map((v, i) => (i ? 'L' : 'M') + along(i) + ' ' + y(v)).join(' ');
  return (
    <div className="ft-bend">
      <svg viewBox="0 0 600 106" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="ft-shade" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="106">
            <stop stopColor="var(--up)" />
            <stop offset=".499" stopColor="var(--up)" />
            <stop offset=".501" stopColor="var(--down)" />
            <stop offset="1" stopColor="var(--down)" />
          </linearGradient>
        </defs>
        {[0, 150, 300, 450, 600].map((x) => (
          <path key={x} d={'M' + x + ' 0V106'} stroke="var(--hair)" vectorEffect="non-scaling-stroke" />
        ))}
        <path d="M0 53H600" stroke="var(--w4)" vectorEffect="non-scaling-stroke" />
        <path d={path + ' L600 53H0Z'} fill="url(#ft-shade)" opacity=".095" />
        <path d={path} stroke="url(#ft-shade)" strokeWidth="1.7" fill="none" vectorEffect="non-scaling-stroke" />
      </svg>
      <i style={{ insetInlineStart: (move + 20) * 2.5 + '%' }}>
        <b style={{ top: (y(points[move + 20] ?? 0) / 106) * 100 + '%' }} />
      </i>
      <input
        type="range"
        aria-label="Move all prices"
        aria-valuetext={percent(move)}
        min="-20"
        max="20"
        value={move}
        onChange={(e) => set(position(e.target.valueAsNumber))}
      />
      <div className="ft-row">
        {[-20, -10, 0, 10, 20].map((x) => (
          <button key={x} type="button" aria-pressed={move === x} onClick={() => set(x)}>
            {x ? percent(x) : 'Now'}
          </button>
        ))}
      </div>
    </div>
  );
}

function Book({ first, source, Pane, phone }: { first: First; source: Plug; Pane: Pane; phone: boolean }) {
  const plug = usePlug(),
    house = useContext(HouseIs),
    open = useOpen();
  const positions = useKnown(source.positions),
    holdings = useKnown(source.holdings),
    account = useKnown(source.account);
  useKnown(source.daily?.assets);
  useKnown(source === plug ? plug.leaving : undefined);
  const trades = positions ?? [],
    coins = holdings ?? [],
    sample = first.book;
  const snapshot = source !== plug;
  const state = sample ? null : first.now;
  const read = state?.at === 'read' ? state : null;
  const made = state?.at === 'copied' ? state.made : null;
  const info = sample ? null : (read?.found ?? made);
  const books = useKnown(first.copy?.books);
  const empty = !trades.length && positions && holdings && !coins.some((h) => h.asset !== 'USDC');
  const bare = trades.filter((p) => !p.stop && p.guardsRead !== 'unknown' && p.guardsRead !== 'old').sort((a, b) => cmp(b.value, a.value));
  const near = trades.filter((p) => p.room !== null && cmp(p.room, '0.10') <= 0).sort((a, b) => cmp(a.room!, b.room!))[0];
  const exposed = near ?? bare[0];
  const hedge = trades.find(
    (p) => p.side === 'short' && p.target && coins.some((c) => c.asset === baseOf(source, p.market) && cmp(c.amount, '0') > 0),
  );
  // The copy may arrive in a different order. Keep the trade the person is looking at while it is still open.
  const initial = exposed?.market ?? hedge?.market ?? 'all';
  const [move, change] = useState(exposed ? (exposed.side === 'long' ? -5 : 5) : -10),
    [asset, select] = useState<string>(initial),
    [walking, ask] = useState(false),
    [editing, edit] = useState(false),
    [clear, confirm] = useState(false);
  const market = asset === 'all' || trades.some((p) => p.market === asset) ? asset : initial,
    focus = trades.find((p) => p.market === market);
  const symbol = focus ? baseOf(source, focus.market) : 'everything';
  const query = 'What if ' + symbol + (move < 0 ? ' falls ' : ' rises ') + Math.abs(move) + '%?';
  const lead = walking && exposed ? exposed : (focus ?? trades[0]);
  const unavailable =
    !holdings ||
    !positions ||
    !account ||
    coins.some((h) => h.value === null) ||
    source.positions.read().is !== 'known' ||
    source.holdings.read().is !== 'known';
  const answer = !unavailable && !empty && move ? toldOf(source, query) : null;
  const walk = trades.length && !snapshot && !unavailable ? toldOf(plug, 'Can I walk away?') : null;
  const to = walk ? leadsTo(walk) : null;

  const go = (p: Position) => (phone ? open('', coinOf(plug, p.market)) : house.desk(p.market));
  const time = sample?.time ?? info?.at;
  const label = sample ? 'Sample account' : info?.address ? 'Read from Hyperliquid' : 'Borrowed account';
  const title = info && snapshot ? 'Value at the time of the read' : 'Account value';
  const tryStop = focus && bare.includes(focus) ? focus : null;
  const target = lead ? baseOf(source, lead.market) : null;
  const [pending, wait] = useState(false);
  const restore = async (approved = false) => {
    if (!first.copy || pending || state?.at !== 'copied') return;
    if (state.asks && !approved) {
      confirm(true);
      return;
    }
    wait(true);
    try {
      const next = await first.copy.clear(approved);
      if (next?.at === 'copied') confirm(!!next.asks);
    } finally {
      wait(false);
    }
  };
  const actions = (
    <div className="ft-row ft-modes">
      <button type="button" className="ft-link" onClick={sample ? first.back : first.leave}>
        {sample ? 'Back' : 'Home'}
      </button>
      {read && !sample ? (
        <button type="button" className="ft-link" onClick={first.back}>
          Another address
        </button>
      ) : null}
      {made && !sample && !clear ? (
        <button type="button" className="ft-link" disabled={pending} onClick={() => void restore()}>
          Clear
        </button>
      ) : null}
    </div>
  );
  return (
    <div className="ft-first ft-book">
      <Pane className="ft-overview" label={label}>
        <div className="ft-row">
          <b>
            {label} · {time ? hour(time) : 'Play money'}
            {sample ? ' · Preview only' : snapshot ? ' · Read only' : ' · Play money'}
          </b>
          {actions}
        </div>
        {state?.at === 'copied' && state.refused ? <p role="alert">{state.refused}</p> : null}
        {clear && state?.at === 'copied' && state.asks ? (
          <div className="ft-row ft-confirm">
            <p>{state.asks}</p>
            <button type="button" className="press quiet" disabled={pending} onClick={() => confirm(false)}>
              Keep
            </button>
            <button type="button" className="press" disabled={pending} onClick={() => void restore(true)}>
              Restore account
            </button>
          </div>
        ) : null}
        {info?.byKey ? <p>{info.byKey}</p> : null}
        {info?.restless ? <p>{info.restless}</p> : null}
        {read?.refused ? (
          <p role="alert">{read.refused}</p>
        ) : read?.asks ? (
          <div className="ft-row ft-confirm">
            <p>{read.asks}</p>
            <button
              type="button"
              className="press"
              disabled={pending}
              onClick={() => {
                if (pending || !first.copy) return;
                wait(true);
                void first.copy.copy().finally(() => wait(false));
              }}
            >
              Copy to play money
            </button>
          </div>
        ) : !sample && snapshot ? (
          <p role="status">Copying to play money…</p>
        ) : null}
        {info && (info.left.length || info.turned.length) ? (
          <details>
            <summary>
              {cash(info.there)} on Hyperliquid · {cash(info.here)} in play money · {info.line ?? 'See details'}
            </summary>
            {info.left.concat(info.turned).map((v, i) => (
              <p key={i}>{v.words}</p>
            ))}
          </details>
        ) : info && cash(info.there) !== cash(info.here) ? (
          <small>
            {cash(info.there)} on Hyperliquid · {cash(info.here)} in play money
          </small>
        ) : info?.line ? (
          <small>{info.line}</small>
        ) : null}
        {info?.elsewhere && cmp(info.elsewhere, '0') > 0 ? (
          <small>About {cash(info.elsewhere)} in vaults and staking stays on Hyperliquid.</small>
        ) : null}
        <div className="ft-pair">
          <div className="ft-summary">
            <small>{title}</small>
            <strong>{cash(info && snapshot ? info.there : account?.everything)}</strong>
            <p>
              {trades.length} open · {coins.filter((c) => c.asset !== 'USDC').length + ' coins'}
            </p>
            {!empty ? (
              <div className="ft-select">
                <div className="ft-row">
                  <h2>What if</h2>
                  <select
                    aria-label="Move prices for"
                    value={market}
                    onChange={(e) => {
                      edit(false);
                      ask(false);
                      select(e.target.value);
                    }}
                  >
                    <option value="all">Everything</option>
                    {trades.map((p) => (
                      <option key={p.market} value={p.market}>
                        {baseOf(source, p.market)}
                      </option>
                    ))}
                  </select>
                  <select aria-label="Change in price" value={move} onChange={(e) => change(Number(e.target.value))}>
                    {Array.from({ length: 41 }, (_, i) => i - 20).map((n) => (
                      <option value={n} key={n}>
                        {n ? percent(n) : 'Now'}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="ft-switch">
                  {[-10, -5, -2, 0, 2, 5, 10].map((n) => (
                    <button type="button" key={n} aria-pressed={move === n} onClick={() => change(n)}>
                      {n ? percent(n) : 'Now'}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
          <div className="ft-outcome" aria-live="polite">
            {empty ? (
              <>
                <h2>Nothing open here.</h2>
                <p>
                  {read?.found.orders.length
                    ? 'There are ' + read.found.orders.length + ' waiting orders.'
                    : 'There are no open trades in this account.'}
                </p>
                {info?.others.map((o) => (
                  <button className="ft-query" key={o.address} type="button" onClick={() => void first.copy?.read({ address: o.address })}>
                    Read {o.name}
                  </button>
                ))}
                {books?.[0] ? (
                  <button className="ft-query" type="button" onClick={() => void first.copy?.read({ book: books[0]!.id })}>
                    Borrow a public account · {books[0].words}
                  </button>
                ) : null}
              </>
            ) : (
              <>
                {focus && focus === near ? (
                  <b>
                    {baseOf(source, focus.market)} is about {pct(focus.room, 1, false)} from liquidation.
                  </b>
                ) : focus && bare.includes(focus) ? (
                  <b>
                    {trades.length >= 10 ? trades.length + ' open · ' + bare.length + ' without a stop · ' : ''}
                    {baseOf(source, focus.market)} {focus.side} has no stop.
                  </b>
                ) : null}
                <h2>
                  {unavailable ? 'Reading positions and prices…' : !move ? 'Current prices' : (answer?.title ?? 'Reading the market…')}
                </h2>
                {answer?.lines.map((line, i) => (
                  <div key={i} className="ft-row">
                    <span>{line.words}</span>
                    <b className={line.text?.startsWith('−') ? 'down' : line.text?.startsWith('+') ? 'up' : ''}>{line.text}</b>
                  </div>
                ))}
                {focus && hedge === focus && move < 0 && answer?.lines.some((l) => l.words.includes('target')) ? (
                  <p>The short ends at its target. The coins keep falling.</p>
                ) : null}
                <small>Estimate before closing fees.</small>
                {tryStop ? (
                  <button
                    type="button"
                    className="ft-query"
                    onClick={() => {
                      ask(false);
                      edit(true);
                    }}
                  >
                    <span>Try a stop on {baseOf(source, tryStop.market)}</span>
                    <b>On chart ↗</b>
                  </button>
                ) : !snapshot && move && answer?.lines.length ? (
                  <button
                    type="button"
                    className="ft-link"
                    onClick={() => {
                      first.leave();
                      showLine(plug, query.replace('?', ''));
                    }}
                  >
                    Ask in search ↗
                  </button>
                ) : null}
              </>
            )}
          </div>
        </div>
      </Pane>
      <Pane className="ft-next" label="What could happen">
        {empty ? (
          <Risk />
        ) : editing && tryStop ? (
          <Stop key={tryStop.market} source={source} trade={tryStop} onBack={() => edit(false)} />
        ) : walking ? (
          <>
            <div className="ft-row">
              <h2>Can I walk away?</h2>
              <button type="button" className="ft-link" onClick={() => ask(false)}>
                Back
              </button>
            </div>
            {sample ? (
              <>
                <p>
                  {bare.length} of {trades.length} open trades without a stop.
                </p>
              </>
            ) : (
              <>
                <strong>{walk?.title}</strong>
                <p>{walk?.topic?.text}</p>
                {to ? (
                  <button type="button" className="press" onClick={() => open('', to[1])}>
                    {to[0]}
                  </button>
                ) : null}
              </>
            )}
            {sample && exposed ? <Stop key={exposed.market} source={source} trade={exposed} onBack={() => ask(false)} /> : null}
          </>
        ) : (
          <>
            <div className="ft-row">
              <h2>If every price moves</h2>
              <small>{market === 'all' ? percent(move) : 'All markets'}</small>
            </div>
            {!unavailable ? (
              <Bend
                source={source}
                move={market === 'all' ? move : 0}
                set={(n) => {
                  select('all');
                  change(n);
                }}
              />
            ) : null}
            {(sample && exposed) || (walk && /\d/.test(walk.title + walk.lines.map((l) => l.text).join())) ? (
              <button type="button" className="ft-query" onClick={() => ask(true)}>
                <span>Can I walk away?</span>
                <b>Check exits ↗</b>
              </button>
            ) : null}
          </>
        )}
        {lead && (!snapshot || sample) && !walking && !editing ? (
          <button type="button" className="press quiet" onClick={() => go(lead)}>
            {phone ? 'Open ' + target : 'Open ' + target + ' on Desk'}
            {sample ? ' · Your account' : ''}
          </button>
        ) : null}
      </Pane>
      <Pane className="ft-positions" label="Open trades">
        <div className="ft-row">
          <h2>Open trades</h2>
          <small>{snapshot ? 'Read only' : 'Play money'} · Select a trade</small>
        </div>
        {!trades.length ? (
          <p>Nothing open now.</p>
        ) : (
          <div className="ft-line ft-key">
            <span>Market</span>
            <span>Size</span>
            <span>Entry</span>
            <span>Stop</span>
            <span>Target</span>
            <span>Open P&amp;L</span>
          </div>
        )}
        {trades.map((p) => {
          const m = marketsBy(source).get(p.market) ?? null,
            base = baseOf(source, p.market);
          return (
            <button
              className="ft-line"
              type="button"
              key={p.market}
              aria-pressed={p === focus}
              onClick={() => {
                edit(false);
                select(p.market);
                ask(false);
              }}
            >
              <span>
                <Face of={base} />
                <b>
                  {base}
                  <small className={p.side === 'long' ? 'up' : 'down'}>
                    {p.side} {p.leverage}×
                  </small>
                </b>
              </span>
              <span>{many(p.size, 10)}</span>
              <span>{priced(m, p.entry)}</span>
              <span>
                {p.stop ? priced(m, p.stop.trigger) : p.guardsRead === 'unknown' || p.guardsRead === 'old' ? 'Unknown' : 'No stop'}
              </span>
              <span>{priced(m, p.target?.trigger)}</span>
              <b className={tone(p.profit)}>{cash(p.profit, true)}</b>
            </button>
          );
        })}
      </Pane>
      <Pane className="ft-coins" label="What you own">
        <h2>What you own</h2>
        {coins.map((h) => (
          <div key={h.asset + h.where} className="ft-row">
            <span>
              <Face of={h.asset} /> {h.asset === 'USDC' ? 'Dollars' : h.asset}
            </span>
            <span>{many(h.amount, 10)}</span>
            <b>{cash(h.value)}</b>
          </div>
        ))}
        {info?.others.length && !empty ? (
          <details>
            <summary>Other accounts on Hyperliquid</summary>
            {info.others.map((o) => (
              <button className="ft-query" key={o.address} type="button" onClick={() => void first.copy?.read({ address: o.address })}>
                Read {o.name}
              </button>
            ))}
          </details>
        ) : null}
        {sample ? <p>Preview only. Search and trading use your own practice account.</p> : null}
      </Pane>
    </div>
  );
}
