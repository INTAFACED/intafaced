/** Under the picture: what moved lately, line by line, what every month did, and what trading costs. */
import { add, isZero, mul, neg, sub } from '../../base/dec.ts';
import { short } from '../../base/format.ts';
import { useMemo, useState, type JSX, type ReactNode } from 'react';
import type { Dec, Refused } from '../../plug.ts';
import type { Line, Statement, Sums, Year } from '../../plug/money.ts';
import { Face, Sign, cash, day, hour, inCoin, many, pct, plain, tone, useKnown, useOpen, usePlug, useSize, when } from '../columns/kit.tsx';
import { booked, listed } from '../columns/cents.ts';
import { everywhere, numberWords } from '../columns/locale.ts';
import { paysNetwork, sumIn } from '../columns/outcome.ts';
import { stillComes } from '../columns/rest.tsx';
import { Why, useNoMoves } from '../columns/state.tsx';
import { bareName, whoseRates } from './cost-rows.ts';
import { secs } from './money-form.tsx';
import { Fits, Lens, Title } from './parts.tsx';
import { Pane } from './pool.tsx';

const END: Record<string, string> = {
  trading: 'Trading',
  wallet: 'Your wallet',
  spending: 'Spending',
  outside: 'Outside',
  somebody: 'Somebody',
};
export const KIND: Record<string, string> = { deposit: 'in', withdrawal: 'out', transfer: 'between', fee: 'line' };
/** Every amount here is in dollars already, so the line says what happened: "Sent", "On its way to trading". */
const brief = (words: string): string => plain(words).replace(/^USDC (\p{L})/u, (_, x: string) => x.toUpperCase());
/** "0.75 BTC bought at 46,514": the coin itself says more than an arrow. `usd`: what was paid or came in, where the line itself has no amount. */
export const coinIn = (l: Line): { asset: string; size: string; way: string; at: string; usd: Dec | null } | null => {
  const m = /^([\d.,]+) (\S+) (bought|sold) at ([\d.,]+)/.exec(l.words);
  if (m) return { size: m[1]!, asset: m[2]!, way: m[3]!, at: m[4]!, usd: null };
  // the exchange names the pair, "BTC-USDC bought", with "0.00208 at 48031" under it
  const pair = /^([^\s-]+)-(?!PERP)\S+ (bought|sold)$/.exec(l.words),
    did = /^([\d.]+) at ([\d.]+)$/.exec(l.more ?? '');
  return pair && did
    ? {
        size: did[1]!,
        asset: pair[1]!,
        way: pair[2]!,
        at: numberWords(Number(did[2]), { maximumFractionDigits: 6 }),
        usd: l.amount ? null : mul(did[1]!, did[2]!, 'half-up'),
      }
    : null;
};
/** A line's amount holds its fee and `out` doesn't, so the fees are named beside it: −$145.00 is "$144.00 went out, $1.00 in fees". */
const sumsOf = (s: Sums): string[] =>
  [
    isZero(s.in) ? '' : `${cash(s.in)} came in`,
    isZero(s.out) ? '' : `${cash(neg(s.out))} went out`,
    isZero(s.fees) ? '' : `${booked(neg(s.fees))} in fees`,
  ].filter(Boolean);
/** Each sum whole, or not at all: `.l-sums` hides what has no room on its line. */
const Whole = ({ of }: { of: readonly string[] }): JSX.Element => (
  <>
    {of.map((x, i) => (
      <i key={x}>{i ? `, ${x}` : x}</i>
    ))}
  </>
);
/** What came before the lines that have room, with its own sums. */
function Before({ to, many: n }: { to: number; many: number }): JSX.Element {
  const open = useOpen(),
    a = useKnown(usePlug().money?.activity({ what: 'money', to }));
  return (
    <button type="button" className="item l-before" onClick={() => open('', { k: 'activity' })}>
      <Sign of="line" />
      <span className="name">
        {n} earlier
        <small className="l-sums">{a?.sums ? <Whole of={sumsOf(a.sums)} /> : null}</small>
      </span>
    </button>
  );
}
export function Lately(): JSX.Element {
  const plug = usePlug(),
    open = useOpen(),
    a = useKnown(plug.money?.activity({ what: 'money' })),
    none = useNoMoves('No money has moved yet. What comes in, goes out or changes place stands here.'),
    [box, { w, h }] = useSize<HTMLDivElement>(),
    fit = Math.max(3, Math.floor(h / 32)),
    all = a?.lines ?? [],
    cols = Math.min(w > 1500 ? 3 : w > 660 ? 2 : 1, Math.max(1, Math.ceil(all.length / fit))),
    // the newest, and one line for what came before them: the sums above are of all of it
    ever = a?.sums?.lines ?? all.length,
    lines = all.slice(0, ever > cols * fit ? cols * fit - 1 : cols * fit),
    before = ever - lines.length,
    places = lines.length + (before > 0 ? 1 : 0),
    rows = Math.max(3, h > 340 ? Math.ceil(places / cols) : Math.min(fit, Math.max(5, Math.ceil(places / cols))));
  return (
    <Pane className="lately" label="What moved lately">
      <Title
        press={() => open('', { k: 'activity' })}
        more={
          a?.sums ? (
            <span className="dim l-sums">
              <Whole of={sumsOf(a.sums)} />
            </span>
          ) : lines.length && a?.coming?.length ? (
            // Where the total stood it says why it is gone (#19916). Without a line the list itself says so.
            <span className="dim">
              <Fits of={stillComes(a.coming)} short="Still being read" />
            </span>
          ) : null
        }
      >
        What moved lately
      </Title>
      <div className="l-list" ref={box} style={{ gridTemplateRows: `repeat(${rows},minmax(0,${h > 340 ? '46px' : '1fr'}))` }}>
        {lines.map((l) => {
          const c = coinIn(l);
          return (
            <button
              key={l.id}
              type="button"
              className={`item${l.state === 'failed' ? ' failed' : ''}`}
              onClick={() => open('', l.move ? { k: 'move', id: l.move } : { k: 'line', id: l.id })}
            >
              {c ? <Face of={c.asset} /> : <Sign of={KIND[l.what] ?? 'line'} />}
              <span className="name">
                {c ? (
                  <>
                    {c.way === 'bought' ? 'Bought' : 'Sold'} {many(c.size.replace(/,/g, ''), 5)} {c.asset}
                    <small>at {c.at}</small>
                  </>
                ) : (
                  <>
                    {brief(l.words)}
                    {l.state === 'on its way' && !/on its way/i.test(l.words) ? <small>on its way</small> : null}
                    {w / cols > 520 && l.more ? <small>{plain(l.more)}</small> : null}
                  </>
                )}
              </span>
              <span className={`n ${l.what === 'deposit' && l.state === 'done' ? 'up' : ''}`}>
                {c?.usd ? cash(c.usd) : (inCoin(l) ?? (l.amount ? listed(l.what, l.amount, l.what !== 'transfer') : ''))}
              </span>
              <span className="n far">{when(l.at) === hour(l.at) ? hour(l.at) : day(l.at)}</span>
            </button>
          );
        })}
        {lines.length && before > 0 ? <Before to={lines.at(-1)!.at} many={before} /> : null}
        {lines.length ? null : <p className="words">{none}</p>}
      </div>
    </Pane>
  );
}
/** Puts a file of theirs on their computer, and says how that went. */
async function keep(ask: Promise<{ name: string; type: string; text: string } | Refused>, say: (words: string) => void): Promise<void> {
  const f = await ask.catch(() => null);
  if (!f || 'refused' in f) {
    say(f && 'refused' in f ? f.words : 'It didn’t work. Try again.');
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([f.text], { type: f.type }));
  a.download = f.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  say('Saved');
}
/** What every month did. `each`: side by side, as many as there is room for. */
export function Months({ each }: { each?: boolean }): JSX.Element {
  const plug = usePlug(),
    all = useKnown(plug.money?.statements) ?? [],
    [id, pick] = useState<string | null>(null),
    s = all.find((x) => x.id === id) ?? all[0],
    [box, { w, h }] = useSize<HTMLDivElement>();
  if (each && all.length > 1)
    return (
      <>
        {all.slice(0, 3).map((x) => (
          <Pane key={x.id} className="months" label={x.name}>
            <Title more={x.running ? <span className="dim">so far</span> : null}>{x.name}</Title>
            <div className="mo-in">
              <Month s={x} />
            </div>
          </Pane>
        ))}
      </>
    );
  return (
    <Pane className="months" label="Month by month">
      <header className="title">
        <h2>Month by month</h2>
        {all.length > 1 ? (
          <Lens<string>
            of={all.slice(0, w > 700 ? 6 : 3).map((x) => [x.id, x.name.split(' ')[0]!] as const)}
            on={s?.id ?? null}
            set={pick}
            label="Which month"
          />
        ) : s ? (
          <span className="dim">{s.name}</span>
        ) : null}
      </header>
      <div className="mo-in" ref={box}>
        {s ? (
          <Month key={s.id} s={s} low={h > 0 && h < LOW} />
        ) : (
          <Why what="Your months" of={[plug.money?.statements]} none="Your first month begins when money comes in." />
        )}
      </div>
    </Pane>
  );
}
/** Below this many pixels eight lines, the note and the button don't all have room. */
const LOW = 210;
/** A month as a bank writes it: with what it began, what came and went, and with what it ends. Every bar stands where the one above it ended. `low`: only the lines in which something happened. */
function Month({ s, low }: { s: Statement; low?: boolean }): JSX.Element {
  const plug = usePlug(),
    [said, tell] = useState('');
  const lines: readonly (readonly [string, Dec])[] = [
    ['Came in', s.in],
    ['Went out', s.out],
    ['Your trades', s.trading],
    ['Your coins', s.coins],
    ['Funding', s.funding],
    ['Fees', s.fees],
    ...(s.apart ? [['Not counted here', s.apart] as const] : []),
    ...(s.corrected ? [['Correction', s.corrected] as const] : []),
  ];
  // Only for drawing: where each step begins and ends.
  let at = Number(s.start);
  const steps = lines
      .filter(([, v]) => !low || !isZero(v))
      .map(([name, v]) => {
        const a = at;
        at += Number(v);
        return { name, v, a, z: at };
      }),
    lo = Math.min(Number(s.start), ...steps.flatMap((x) => [x.a, x.z])),
    hi = Math.max(Number(s.start), ...steps.flatMap((x) => [x.a, x.z])),
    pad = (hi - lo) * 0.04 || 1,
    X = (v: number): number => ((v - lo + pad) / (hi - lo + 2 * pad)) * 100;
  return (
    <>
      <div className="mo-lines">
        <div className="mo-line last">
          <span className="name">It began with</span>
          <i>{everywhere(s.from)}</i>
          <span className="n">{cash(s.start)}</span>
        </div>
        {steps.map((x) => (
          <div key={x.name} className={`mo-line ${tone(x.v)}`}>
            <span className="name">{x.name}</span>
            <i>
              {!isZero(x.v) ? (
                <b style={{ left: `${Math.min(X(x.a), X(x.z))}%`, width: `${Math.max(0.6, Math.abs(X(x.z) - X(x.a)))}%` }} />
              ) : null}
            </i>
            <span className="n">{!isZero(x.v) ? cash(x.v, true) : '–'}</span>
          </div>
        ))}
        <div className="mo-line last">
          <span className="name">{s.running ? 'You have now' : 'It ended with'}</span>
          <i>{s.running ? null : everywhere(s.to)}</i>
          <span className="n">{cash(s.end)}</span>
        </div>
      </div>
      <div className="mo-foot">
        <p className="words" title={s.note ?? undefined}>
          {s.note}
        </p>
        <button type="button" onClick={() => void keep(plug.money!.file({ statement: s.id }), tell)}>
          {said || 'Save it as a file'}
        </button>
      </div>
    </>
  );
}
/** Every year as a tax form asks for it, each with its file. `tall`: line under line, in a narrow column. */
export function Years({ tall }: { tall?: boolean }): JSX.Element {
  const plug = usePlug(),
    all = useKnown(plug.money?.years) ?? [],
    [said, tell] = useState<Readonly<Record<string, string>>>({}),
    of = (y: Year): readonly (readonly [string, Dec])[] => [
      ['Trades', sub(y.closed, y.sold ?? '0')],
      ...(y.sold ? [['Coins you sold', y.sold] as const] : []),
      ['Funding', y.funding],
      ['Fees', y.fees],
      [y.running ? 'So far' : 'Together', y.booked],
    ],
    file = (y: Year): JSX.Element => (
      <button type="button" onClick={() => void keep(plug.money!.file({ year: y.id }), (w) => tell((o) => ({ ...o, [y.id]: w })))}>
        {said[y.id] ?? 'Every trade as a file'}
      </button>
    ),
    none = all.length ? null : <Why what="Your years" of={[plug.money?.years]} none="No trade has ended yet." />;
  if (tall)
    return (
      <Pane className="years tall" label="For your taxes">
        <Title more={all[0] ? file(all[0]) : null}>For your taxes{all[0] ? `, ${all[0].id}` : ''}</Title>
        <div className="list">
          {all[0]
            ? of(all[0]).map(([n, v]) => (
                <div key={n} className="co-line">
                  <span className="name">{n}</span>
                  <span className={`n wide ${tone(v)}`}>{cash(v, true)}</span>
                </div>
              ))
            : none}
          {all[0] ? <p className="v-none">Coins you kept and trades still open aren’t in it.</p> : null}
        </div>
      </Pane>
    );
  return (
    <Pane className="years" label="For your taxes">
      <Title more={<span className="dim">Coins you kept and trades still open aren’t in it</span>}>For your taxes</Title>
      <div className="y-list">
        {all.slice(0, 2).map((y) => (
          <div key={y.id} className="y-line">
            <strong>{y.id}</strong>
            {of(y).map(([n, v]) => (
              <span key={n} className="y-cell">
                <small>{n}</small>
                <b className={tone(v)}>{cash(v, true)}</b>
              </span>
            ))}
            {file(y)}
          </div>
        ))}
        {none}
      </div>
    </Pane>
  );
}
/** One rate. Where another row has the same name, a press names every market it is for. */
function Rate({
  of,
  whose,
  now,
  waits,
}: {
  of: { name: string; markets: readonly string[] };
  whose: ReturnType<typeof whoseRates>[number] | undefined;
  now: string;
  waits: string;
}): JSX.Element {
  const [on, set] = useState(false),
    line = (
      <>
        <span className="name">
          {of.name === 'Perps' ? 'Coins, long and short' : of.name === 'Spot' ? 'Coins to own' : of.name}
          <small>{whose ? whose.said : of.markets.length === 1 ? bareName(of.markets[0]!) : `${of.markets.length} markets`}</small>
        </span>
        <span className="n">{now}</span>
        <span className="n">{waits}</span>
      </>
    );
  if (!whose) return <div className="co-line">{line}</div>;
  return (
    <>
      <button type="button" className="co-line co-whose" aria-expanded={on} onClick={() => set(!on)}>
        {line}
      </button>
      {on ? <p className="co-all">{whose.all.join(', ')}</p> : null}
    </>
  );
}
/** What it costs, apart from the network: moving money, and trading with it. */
export function Costs({ under }: { under?: ReactNode } = {}): JSX.Element {
  const plug = usePlug(),
    fees = useKnown(plug.money?.fees),
    market = useKnown(plug.markets),
    whose = useMemo(() => whoseRates(fees?.trading ?? [], new Map(market?.map((m) => [m.id, m]))), [fees, market]),
    ways = useKnown(plug.money?.ways) ?? [],
    [box, { h }] = useSize<HTMLDivElement>(),
    all = ways.filter((x) => x.asset === 'USDC' && x.to !== x.from),
    /** They stand below where every line has its height (leaving room for `under` when present), or not at all. */
    avail = under ? Math.max(0, h - 140) : h,
    moving = avail >= ((fees?.trading.length ?? 0) + 2 + all.length) * 27 + 104 ? all : [],
    /** Two ways between the same places: then the network tells them apart. */ twice = (x: (typeof moving)[number]): boolean =>
      moving.some((y) => y !== x && y.from === x.from && y.to === x.to),
    rate = (x: { exchange: Dec; ours: Dec }): string => pct(add(x.exchange, x.ours), 3, false);
  return (
    <div className="m-rest" ref={box}>
      <Pane className="costs" label="What trading costs you">
        <Title
          more={
            <>
              <span className="n">at once</span>
              <span className="n">when it waits</span>
            </>
          }
        >
          What trading costs you
        </Title>
        <div className="list">
          {fees ? null : <Why what="The fees" of={[plug.money?.fees]} />}
          {fees?.trading.map((f, i) => (
            <Rate key={`${f.name} ${f.markets[0] ?? ''}`} of={f} whose={whose[i]} now={rate(f.now)} waits={rate(f.waits)} />
          ))}
          {fees?.volume ? (
            <div className="co-line">
              <span className="name dim">Traded in 14 days</span>
              <span className="n wide">{cash(fees.volume)}</span>
            </div>
          ) : null}
          {fees?.next ? (
            <div className="co-line">
              <span className="name dim" data-open>
                {/* "Futures, from $5,000,000", and "From $5M" where that has no room: an amount that is cut reads like another one. */}
                <Fits
                  of={`Futures, from ${cash(fees.next.volume).split('.')[0]}`}
                  short={`From $${short(fees.next.volume).replace(/\.0+(?=[A-Z])/, '')}`}
                />
              </span>
              <span className="n">{rate(fees.next.now)}</span>
              <span className="n">{rate(fees.next.waits)}</span>
            </div>
          ) : null}
          {moving.length ? (
            <>
              <header className="title co-two">
                <h2>What moving costs you</h2>
                <span>
                  <span className="n">fee</span>
                  <span className="n">takes</span>
                </span>
              </header>
              {moving.map((x) => (
                <div key={x.id} className="co-line">
                  <span className="name">
                    {END[x.from]} to {END[x.to]!.toLowerCase()}
                    {twice(x) && x.network ? <small>on {x.network}</small> : null}
                  </span>
                  <span className="n" data-open>
                    {x.fee === null ? 'not known' : !isZero(x.fee) ? sumIn(x.asset, x.fee) : paysNetwork(x) ? 'network’s' : 'free'}
                  </span>
                  <span className="n">{x.takes === null ? '–' : secs(x.takes)}</span>
                </div>
              ))}
            </>
          ) : null}
        </div>
      </Pane>
      {under}
    </div>
  );
}
