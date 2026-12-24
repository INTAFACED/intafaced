/** Under the picture: what moved lately, line by line, what every month did, and what trading costs. */
import { add, isZero, mul } from '../../base/dec.ts';
import { useState, type JSX } from 'react';
import type { Dec } from '../../plug.ts';
import type { Line } from '../../plug/money.ts';
import { Face, Sign, cash, day, hour, many, pct, plain, tone, useKnown, useOpen, usePlug, useSize, when } from '../columns/kit.tsx';
import { numberWords } from '../columns/locale.ts';
import { Why } from '../columns/state.tsx';
import { secs } from './money-form.tsx';
import { Lens, Title } from './parts.tsx';
import { Pane } from './pool.tsx';

const END: Record<string, string> = {
  trading: 'Trading',
  wallet: 'Your wallet',
  spending: 'Spending',
  outside: 'Outside',
  somebody: 'Somebody',
};
export const KIND: Record<string, string> = { deposit: 'in', withdrawal: 'out', transfer: 'between', fee: 'line' };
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
export function Lately(): JSX.Element {
  const plug = usePlug(),
    open = useOpen(),
    a = useKnown(plug.money?.activity({ what: 'money' })),
    [box, { w, h }] = useSize<HTMLDivElement>(),
    fit = Math.max(3, Math.floor(h / 32)),
    all = a?.lines ?? [],
    cols = Math.min(w > 1500 ? 3 : w > 660 ? 2 : 1, Math.max(1, Math.ceil(all.length / fit))),
    lines = all.slice(0, cols * fit),
    rows = Math.max(3, h > 340 ? Math.ceil(lines.length / cols) : fit);
  return (
    <Pane className="lately" label="What moved lately">
      <Title
        press={() => open('', { k: 'activity' })}
        more={
          a ? (
            <span className="dim">
              {Number(a.sums.in) ? `${cash(a.sums.in)} came in` : ''}
              {Number(a.sums.out) ? `, ${cash(a.sums.out.replace('-', ''))} went out` : ''}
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
                    {plain(l.words)}
                    {l.state === 'on its way' ? <small>on its way</small> : null}
                  </>
                )}
              </span>
              <span className={`n ${l.what === 'deposit' && l.state === 'done' ? 'up' : ''}`}>
                {l.amount ? cash(l.amount, l.what !== 'transfer') : ''}
              </span>
              <span className="n far">{when(l.at) === hour(l.at) ? hour(l.at) : day(l.at)}</span>
            </button>
          );
        })}
        {lines.length ? null : (
          <Why
            what="What moved"
            of={[plug.money?.activity({ what: 'money' })]}
            none="No money has moved yet. What comes in, goes out or changes place stands here."
          />
        )}
      </div>
    </Pane>
  );
}
/** A month as a bank writes it: with what it began, what came and went, and with what it ends. Every bar stands where the one above it ended. */
export function Months(): JSX.Element {
  const plug = usePlug(),
    all = useKnown(plug.money?.statements) ?? [],
    [id, pick] = useState<string | null>(null),
    s = all.find((x) => x.id === id) ?? all[0],
    [said, tell] = useState(''),
    [box, { w }] = useSize<HTMLDivElement>();
  const save = async (): Promise<void> => {
    if (!s) return;
    const f = await plug.money!.file({ statement: s.id }).catch(() => null);
    if (!f || 'refused' in f) {
      tell(f && 'refused' in f ? f.words : 'It didn’t work. Try again.');
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([f.text], { type: f.type }));
    a.download = f.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    tell('Saved');
  };
  const lines: readonly (readonly [string, Dec])[] = s
    ? [
        ['Came in', s.in],
        ['Went out', s.out],
        ['Your trades', s.trading],
        ['Your coins', s.coins],
        ['Funding', s.funding],
        ['Fees', s.fees],
      ]
    : [];
  // Only for drawing: where each step begins and ends.
  let at = Number(s?.start ?? 0);
  const steps = lines.map(([name, v]) => {
      const a = at;
      at += Number(v);
      return { name, v, a, z: at };
    }),
    lo = Math.min(Number(s?.start ?? 0), ...steps.flatMap((x) => [x.a, x.z])),
    hi = Math.max(Number(s?.start ?? 0), ...steps.flatMap((x) => [x.a, x.z])),
    pad = (hi - lo) * 0.04 || 1,
    X = (v: number): number => ((v - lo + pad) / (hi - lo + 2 * pad)) * 100;
  return (
    <Pane className="months" label="Month by month">
      <header className="title">
        <h2>Month by month</h2>
        {all.length > 1 ? (
          <Lens<string>
            of={all.slice(0, w > 700 ? 6 : 3).map((x) => [x.id, x.name.split(' ')[0]!] as const)}
            on={s?.id ?? null}
            set={(x) => {
              pick(x);
              tell('');
            }}
            label="Which month"
          />
        ) : s ? (
          <span className="dim">{s.name}</span>
        ) : null}
      </header>
      <div className="mo-in" ref={box}>
        {s ? (
          <>
            <div className="mo-line last">
              <span className="name">It began with</span>
              <i />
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
              <i>
                <button type="button" onClick={() => void save()}>
                  {said || 'Save it as a file'}
                </button>
              </i>
              <span className="n">{cash(s.end)}</span>
            </div>
            {s.note ? <p className="words">{s.note}</p> : null}
          </>
        ) : (
          <Why what="Your months" of={[plug.money?.statements]} none="Your first month begins when money comes in." />
        )}
      </div>
    </Pane>
  );
}
/** Every year as a tax form asks for it, each with its file. */
export function Years(): JSX.Element {
  const plug = usePlug(),
    all = useKnown(plug.money?.years) ?? [],
    [said, tell] = useState<Readonly<Record<string, string>>>({});
  const save = async (id: string): Promise<void> => {
    const f = await plug.money!.file({ year: id }).catch(() => null),
      say = (w: string): void => tell((o) => ({ ...o, [id]: w }));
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
  };
  const cell = (n: string, v: Dec): JSX.Element => (
    <span className="y-cell">
      <small>{n}</small>
      <b className={tone(v)}>{cash(v, true)}</b>
    </span>
  );
  return (
    <Pane className="years" label="For your taxes">
      <Title more={<span className="dim">Coins you kept and trades still open aren’t in it</span>}>For your taxes</Title>
      <div className="y-list">
        {all.slice(0, 2).map((y) => (
          <div key={y.id} className="y-line">
            <strong>{y.id}</strong>
            {cell('Trades', y.closed)}
            {cell('Funding', y.funding)}
            {cell('Fees', y.fees)}
            {cell(y.running ? 'So far' : 'Together', y.booked)}
            <button type="button" onClick={() => void save(y.id)}>
              {said[y.id] ?? 'Every trade as a file'}
            </button>
          </div>
        ))}
        {all.length ? null : <Why what="Your years" of={[plug.money?.years]} none="No trade has ended yet." />}
      </div>
    </Pane>
  );
}
/** What it costs, apart from the network: moving money, and trading with it. */
export function Costs(): JSX.Element {
  const plug = usePlug(),
    fees = useKnown(plug.money?.fees),
    ways = useKnown(plug.money?.ways) ?? [],
    [box, { h }] = useSize<HTMLDivElement>(),
    moving = h > 470 ? ways.filter((x) => x.asset === 'USDC' && x.to !== x.from) : [],
    /** Two ways between the same places: then the network tells them apart. */ twice = (x: (typeof moving)[number]): boolean =>
      moving.some((y) => y !== x && y.from === x.from && y.to === x.to),
    rate = (x: { exchange: Dec; ours: Dec }): string => pct(add(x.exchange, x.ours), 3, false);
  return (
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
      <div className="list" ref={box}>
        {fees ? null : <Why what="The fees" of={[plug.money?.fees]} />}
        {fees?.trading.map((f) => (
          <div key={`${f.name} ${f.markets[0] ?? ''}`} className="co-line">
            <span className="name">
              {f.name === 'Perps' ? 'Coins, long and short' : f.name === 'Spot' ? 'Coins to own' : f.name}
              <small>{f.markets.length === 1 ? f.markets[0]!.replace(/^\w+:|-.*$/g, '') : `${f.markets.length} markets`}</small>
            </span>
            <span className="n">{rate(f.now)}</span>
            <span className="n">{rate(f.waits)}</span>
          </div>
        ))}
        {fees?.volume ? (
          <div className="co-line">
            <span className="name dim">Traded in 14 days</span>
            <span className="n wide">{cash(fees.volume)}</span>
          </div>
        ) : null}
        {fees?.next ? (
          <div className="co-line">
            <span className="name dim">Cheaper from {cash(fees.next.volume).split('.')[0]}</span>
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
                <span className="n">{x.fee === null ? 'not known' : !isZero(x.fee) ? cash(x.fee) : 'free'}</span>
                <span className="n">{x.takes === null ? '–' : secs(x.takes)}</span>
              </div>
            ))}
          </>
        ) : null}
      </div>
    </Pane>
  );
}
