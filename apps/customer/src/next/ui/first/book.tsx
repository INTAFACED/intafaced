import { useContext, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import { cmp } from '../../base/dec.ts';
import type { Plug, Position } from '../../plug.ts';
import { pct, Face, HouseIs, cash, hour, many, marketsBy, priced, tone, useKnown, useOpen, usePlug } from '../columns/kit.tsx';
import { baseOf, coinOf } from '../columns/trail.ts';
import { ifAll, readNow } from '../sheet/rows.ts';
import { toldOf } from '../glass/stage-told.ts';
import { leadsTo } from '../glass/asked.tsx';
import { Stop } from './risk.tsx';
import { showLine, type First } from './entry.ts';
import type { Found } from './copy.ts';

type Pane = ComponentType<{ className?: string; label: string; children: ReactNode }>;
const percent = (n: number) => (n < 0 ? '−' : n > 0 ? '+' : '') + Math.abs(n) + '%';

export function AccountView({ first, Pane, phone = false }: { first: First; Pane: Pane; phone?: boolean }) {
  const plug = usePlug();
  const state = first.now;
  if (!first.book) {
    if (state?.at === 'read') return <Before found={state.found} first={first} Pane={Pane} />;
    if (state?.at === 'copied' && !first.copied && state.found) return <Before found={state.found} first={first} Pane={Pane} />;
  }
  return <Book first={first} source={first.book?.plug ?? plug} Pane={Pane} phone={phone} />;
}

function Before({ first, found, Pane }: { first: First; found: Found; Pane: Pane }) {
  const step = first.now?.at === 'read' ? first.now : null,
    plug = usePlug();
  return (
    <div className="ft-first ft-book">
      <Pane label="Account preview" className="ft-overview">
        <div className="ft-row">
          <h2>Read only · {hour(found.at)}</h2>
          <button type="button" className="ft-link" onClick={first.leave}>
            Back to Home
          </button>
        </div>
        <strong>{cash(found.there)}</strong>
        <p>
          {found.trades.length} positions · {found.orders.length} orders · {found.coins.length} coins
        </p>
        <p>{found.line}</p>
        <p>{found.restless}</p>
        {found.left.concat(found.turned).map((q, i) => (
          <small key={i}>{q.words}</small>
        ))}
        {step?.refused ? (
          <p role="alert">{step.refused}</p>
        ) : step?.asks ? (
          <>
            <p>{step.asks}</p>
            <button type="button" className="press" onClick={() => first.copy?.copy()}>
              Copy to play money
            </button>
          </>
        ) : (
          <p role="status">Copying to play money…</p>
        )}
      </Pane>
      <Pane label="Open trades">
        <h2>Open trades</h2>
        {found.trades.map((p) => (
          <div className="ft-line" key={p.market}>
            <b>{baseOf(plug, p.market)}</b>
            <span>
              {p.side} · {p.leverage}×
            </span>
            <span>{p.size}</span>
            <span>{p.entry}</span>
            <b className={tone(p.result)}>{cash(p.result, true)}</b>
          </div>
        ))}
      </Pane>
      <Pane label="What you own">
        <h2>What you own</h2>
        {found.coins.map((c) => (
          <div key={c.coin} className="ft-line">
            <b>{c.coin}</b>
            <span>{c.size}</span>
            <span>{cash(c.worth)}</span>
          </div>
        ))}
        <div className="ft-row">
          Dollars<b>{cash(found.dollars)}</b>
        </div>
      </Pane>
    </div>
  );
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
  const bare = trades.filter((p) => !p.stop && p.guardsRead !== 'unknown' && p.guardsRead !== 'old').sort((a, b) => cmp(b.value, a.value));
  const near = trades.filter((p) => p.room !== null && cmp(p.room, '0.10') <= 0).sort((a, b) => cmp(a.room!, b.room!))[0];
  const exposed = near ?? bare[0];
  const [move, change] = useState(exposed ? (exposed.side === 'long' ? -5 : 5) : -10),
    [asset, select] = useState(''),
    [walking, ask] = useState(false),
    [editing, edit] = useState(false),
    [clear, confirm] = useState(false);
  const hedge = trades.find(
    (p) => p.side === 'short' && p.target && coins.some((c) => c.asset === baseOf(source, p.market) && cmp(c.amount, '0') > 0),
  );
  const market = asset || exposed?.market || hedge?.market || 'all',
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
  const answer = !unavailable && move ? toldOf(source, query) : null;
  const walk = trades.length && !sample ? toldOf(plug, 'Can I walk away?') : null;
  const to = walk ? leadsTo(walk) : null;
  const made = first.now?.at === 'copied' ? first.now.made : null;
  const go = (p: Position) => (phone ? open('', coinOf(plug, p.market)) : house.desk(p.market));
  const time = sample?.time ?? made?.at;
  const label = sample ? 'Sample account' : made?.address ? 'Hyperliquid' : 'Borrowed account';
  const title = 'Account value';
  const tryStop = focus && bare.includes(focus) ? focus : null;
  const target = lead ? baseOf(source, lead.market) : null;
  const actions = (
    <div className="ft-row ft-modes">
      <button type="button" className="ft-link" onClick={sample ? first.back : first.leave}>
        {sample ? 'Back' : 'Home'}
      </button>
      {made && !sample ? (
        <button type="button" className="ft-link" onClick={() => confirm(true)}>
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
            {sample ? ' · Preview only' : ''}
          </b>
          {actions}
        </div>
        {clear ? (
          <div className="ft-row">
            <p>Restore the previous account? Trades made on this copy will go too.</p>
            <button type="button" className="press quiet" onClick={() => confirm(false)}>
              Keep
            </button>
            <button
              type="button"
              className="press"
              onClick={() => {
                first.copy?.clear();
                first.back();
              }}
            >
              Restore account
            </button>
          </div>
        ) : null}
        {made?.line ? (
          <details>
            <summary>{made.line}</summary>
            {made.left.concat(made.turned).map((v, i) => (
              <p key={i}>{v.words}</p>
            ))}
          </details>
        ) : null}
        <div className="ft-pair">
          <div className="ft-summary">
            <small>{title}</small>
            <strong>{cash(account?.everything)}</strong>
            <p>
              {trades.length} open · {coins.filter((c) => c.asset !== 'USDC').length + ' coins'}
            </p>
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
          </div>
          <div className="ft-outcome" aria-live="polite">
            {focus && focus === near ? (
              <b>
                {baseOf(source, focus.market)} is {pct(focus.room, 1, false)} from liquidation.
              </b>
            ) : focus && bare.includes(focus) ? (
              <b>
                {trades.length >= 10 ? trades.length + ' open · ' + bare.length + ' without a stop · ' : ''}
                {baseOf(source, focus.market)} {focus.side} has no stop.
              </b>
            ) : null}
            <h2>{unavailable ? 'Reading positions and prices…' : !move ? 'Current prices' : (answer?.title ?? 'Reading the market…')}</h2>
            {answer?.lines.map((line, i) => (
              <div key={i} className="ft-row">
                <span>{line.words}</span>
                <b className={line.text?.startsWith('−') ? 'down' : line.text?.startsWith('+') ? 'up' : ''}>{line.text}</b>
              </div>
            ))}
            {focus && hedge === focus && move < 0 && answer?.lines.some((l) => l.words.includes('target')) ? (
              <p>The short ends at its target. The coins keep falling.</p>
            ) : null}
            <small>Estimate before closing fees. Shared margin can cause earlier liquidation.</small>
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
            ) : !sample && move && answer?.lines.length ? (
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
          </div>
        </div>
      </Pane>
      <Pane className="ft-next" label="What could happen">
        {editing && tryStop ? (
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
        {lead && !walking && !editing ? (
          <button type="button" className="press quiet" onClick={() => go(lead)}>
            {phone ? 'Open ' + target : 'Open ' + target + ' on Desk'}
            {sample ? ' · Your account' : ''}
          </button>
        ) : null}
      </Pane>
      <Pane className="ft-positions" label="Open trades">
        <div className="ft-row">
          <h2>Open trades</h2>
          <small>Play money · Select a trade</small>
        </div>
        <div className="ft-line ft-key">
          <span>Market</span>
          <span>Size</span>
          <span>Entry</span>
          <span>Stop</span>
          <span>Target</span>
          <span>Open P&amp;L</span>
        </div>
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
        {sample ? <p>Preview only. Search and trading use your own practice account.</p> : null}
      </Pane>
    </div>
  );
}
