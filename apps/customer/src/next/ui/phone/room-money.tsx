/** Phone Money room: where balances lie, what moves, and who you send to. */
import type { JSX } from 'react';
import { cmp } from '../../base/dec.ts';
import { countedIn } from '../../base/total.ts';
import { usePart } from '../../base/use-live.ts';
import type { Move, Where } from '../../plug/money.ts';
import { sharesOf } from '../columns/home.tsx';
import { Sign, cash, useKnown, usePlug, when } from '../columns/kit.tsx';
import { NOT_SAID, leavesOf, useAllLeaves } from '../columns/leaves.ts';
import { Unread, Why, useGap, useUnread } from '../columns/state.tsx';
import { dueWords, outcomeOf } from '../columns/outcome.ts';
import { known } from '../columns/trail.ts';
import { shadeOf, useLook } from '../glass/tone.ts';
import { came, saidOf } from './add.tsx';
import { Line, Presses, Title, Tube, useLines, whole } from './home.tsx';
import { useOpens } from './opens.ts';
import { Pane } from './pool.tsx';
import { Lead } from './room-lead.tsx';

const WHERE: Record<Where, readonly [string, string]> = {
  trading: ['Trading', 'chart'],
  wallet: ['Your wallet', 'wallet'],
  spending: ['Spending', 'card'],
};
const USABLE: Record<Where, string> = { wallet: 'in wallet', trading: 'in trading', spending: 'to spend' };
/** Whole percents that add up to a hundred: what rounding leaves over goes to those that lost most by it. */
function hundred(all: readonly number[]): readonly number[] {
  const sum = all.reduce((a, b) => a + b, 0);
  if (!(sum > 0)) return all.map(() => 0);
  const raw = all.map((v) => (v / sum) * 100),
    out = raw.map(Math.floor),
    left = 100 - out.reduce((a, b) => a + b, 0);
  raw
    .map((v, i) => [v - out[i]!, i] as const)
    .sort((a, b) => b[0] - a[0])
    .slice(0, left)
    .forEach(([, i]) => {
      out[i]!++;
    });
  return out;
}
const FaceOf = ({ m }: { m: Move }): JSX.Element => (
  <Sign of={m.kind === 'send' ? 'person' : m.kind === 'deposit' || m.kind === 'receive' ? 'in' : 'between'} />
);
export function MoneyRoom(): JSX.Element {
  const gap = useGap(usePlug().money?.places);
  const plug = usePlug(),
    open = useOpens();
  useLines(plug);
  useLook();
  // Only re-render MoneyRoom when displayed 0.1% portfolio shares or unpriced-coin count change, not on every tick.
  usePart(plug.holdings, (list) => {
    let sum = 0;
    const by = new Map<string, number>();
    const blankSet = new Set<string>();
    for (const h of countedIn(list)) {
      if (h.onItsWay) continue;
      const v = Number(h.value ?? 0);
      if (v > 0) {
        by.set(h.asset, (by.get(h.asset) ?? 0) + v);
        sum += v;
      } else if (!h.value && cmp(h.amount, '0') > 0) blankSet.add(h.asset);
    }
    const shareKey = sum > 0 ? [...by.entries()].map(([a, v]) => `${a}:${Math.round((v / sum) * 1000)}`).join() : '';
    return `${shareKey}|${blankSet.size}`;
  });
  const places = useKnown(plug.money?.places) ?? [],
    gaps = useKnown(plug.money?.gaps) ?? [],
    people = useKnown(plug.money?.people) ?? [],
    moves = useKnown(plug.money?.moves) ?? [],
    parts = sharesOf(plug),
    sum = parts.reduce((n, x) => n + x.v, 0) || 1,
    first = parts.slice(0, parts.length > 8 ? 7 : 8),
    others = parts.slice(first.length);
  // What stands still until they do something is never told as if it were already travelling.
  const waits = moves.filter((m) => m.needs && !m.endedAt),
    going = moves.filter((m) => !m.needs && !m.endedAt),
    done = moves.filter((m) => m.endedAt).slice(0, 6),
    counted = places.filter((p) => !p.aside),
    held = counted.reduce((n, p) => n + Number(p.value), 0) || 1,
    whole100 = hundred(counted.map((p) => Number(p.value)));
  // The same sum as on the Mac and in the search line, and under it the places it lies in.
  const left = useAllLeaves(),
    says = places.map((p) => ({ where: p.where, amount: leavesOf(p, gaps).amount })),
    ready = says.flatMap((x) => (x.amount !== null && cmp(x.amount, '0') > 0 ? [[x.where, x.amount] as const] : [])),
    /** Its money is there, and only what may leave of it was not said. */ unsaid = says.filter(
      (x) => x.amount === null && places.some((p) => p.where === x.where && p.read !== 'unknown'),
    ),
    silent = useUnread(),
    /** One calm line for all places that don't answer. */ beyond = gaps.filter(
      (g) => silent.length < 2 || (!silent.some((x) => x.id === g.id) && !g.id.startsWith('leaves-')),
    ),
    hold = plug.holdings.read(),
    unread = places.filter((p) => p.read === 'unknown'),
    lost = hold.is === 'unknown' || (places.length > 0 && unread.length === places.length),
    [main, cents] = (lost || plug.money?.mayLeave.read().is === 'unknown' ? NOT_SAID : left ? cash(left.amount) : gap).split('.');
  // A coin without a price has no share in a picture of shares: it is counted beside it, never left out in silence.
  const blank = new Set(
    countedIn(known(hold) ?? [])
      .filter((h) => !h.value && cmp(h.amount, '0') > 0)
      .map((h) => h.asset),
  ).size;
  return (
    <div className="money">
      <Lead
        label={left?.label ?? 'Can leave now'}
        figure={
          <>
            {main}
            {cents ? <i>{`.${cents}`}</i> : null}
          </>
        }
      >
        {lost ? (
          <span>It can’t be read right now</span>
        ) : ready.length || unread.length || unsaid.length ? (
          <>
            {ready.map(([w, v]) => (
              <span key={w}>
                {whole(v)} {USABLE[w]}
              </span>
            ))}
            {unread.map((p) => (
              <span key={p.where}>{WHERE[p.where][0]} not read</span>
            ))}
            {unsaid.map((x) => (
              <span key={x.where}>{WHERE[x.where][0]} not known</span>
            ))}
          </>
        ) : (
          ' '
        )}
      </Lead>
      <Presses />
      {waits.length ? (
        <Pane className="warm" needs label="Needs you">
          <Title>Needs you</Title>
          {waits.map((m) => (
            <Line
              key={m.id}
              className="need"
              to={{ k: 'move', id: m.id }}
              face={<FaceOf m={m} />}
              name={outcomeOf(m).line}
              sub={outcomeOf(m).under}
              mid={
                <em className="press">{m.needs!.what === 'code' ? 'Enter code' : m.needs!.what === 'signature' ? 'Sign it' : 'Go on'}</em>
              }
            />
          ))}
        </Pane>
      ) : null}
      {going.length ? (
        <Pane label="On its way">
          <Title>On its way</Title>
          {going.map((m) => (
            <Line
              key={m.id}
              className="need"
              to={{ k: 'move', id: m.id }}
              face={<FaceOf m={m} />}
              name={outcomeOf(m).line}
              sub={dueWords(m)}
            />
          ))}
        </Pane>
      ) : null}
      <Pane className="places" label="Where it lies">
        <Title to={{ k: 'worth' }}>Where it lies</Title>
        {places.map((p) => (
          <Line
            key={p.where}
            className="place"
            to={{ k: 'place', where: p.where }}
            face={<Sign of={WHERE[p.where][1]} />}
            name={WHERE[p.where][0]}
            sub={p.where === 'wallet' ? 'Only you' : p.keptBy}
            mid={
              <span className="fill">
                <i style={{ width: !p.aside && Number(p.value) > 0 ? `${Math.max(1.5, (Number(p.value) / held) * 100)}%` : 0 }} />
              </span>
            }
            b={p.read === 'unknown' ? 'Not read' : cash(p.value)}
            d={p.read === 'unknown' ? '' : <span className="dim">{p.aside ? 'not counted' : `${whole100[counted.indexOf(p)]}%`}</span>}
          />
        ))}
        {silent.length > 1 ? (
          <p className="words">
            <Unread all={silent} />
          </p>
        ) : null}
        {beyond.map((g) => (
          <p key={g.id} className="words warn">
            {g.words}
          </p>
        ))}
      </Pane>
      {parts.length > 1 ? (
        <Pane className="made" label="What it is made of">
          <Title
            to={{ k: 'worth' }}
            more={
              <span className="dim">
                {others.length
                  ? `${parts.length - (parts.some((x) => x.id === 'USDC') ? 1 : 0)} coins${parts.some((x) => x.id === 'USDC') ? ' and dollars' : ''}`
                  : ''}
              </span>
            }
          >
            What it is made of
          </Title>
          <Tube />
          <div className="m-of">
            {first.map((x) => (
              <button key={x.id} type="button" onClick={() => open(x.id === 'USDC' ? { k: 'worth' } : { k: 'coin', id: x.id }, -1)}>
                <i style={{ background: shadeOf(x.id, parts) }} />
                <b>{x.name}</b>
                <span>{((x.v / sum) * 100).toFixed(1)}%</span>
              </button>
            ))}
            {others.length ? (
              <button type="button" onClick={() => open({ k: 'worth' }, -1)}>
                <i className="more" />
                <b>{others.length} more</b>
                <span>{((others.reduce((n, x) => n + x.v, 0) / sum) * 100).toFixed(1)}%</span>
              </button>
            ) : null}
          </div>
          {blank ? (
            <p className="words">{blank === 1 ? 'One more coin has no price right now' : `${blank} more coins have no price right now`}</p>
          ) : null}
        </Pane>
      ) : null}
      <Pane className="people" label="People">
        <Title to={{ k: 'people' }}>Send to somebody</Title>
        <div className="faces" style={{ gridTemplateColumns: `repeat(${Math.max(4, Math.min(4, people.length) + 1)},minmax(0,1fr))` }}>
          {people.slice(0, 4).map((p) => (
            <button key={p.id} type="button" onClick={() => open({ k: 'send', to: p.address, name: p.name }, -1)}>
              {p.name ? <i>{[...p.name][0]!.toUpperCase()}</i> : <Sign of="person" />}
              <b>{p.name ?? `${p.address.slice(0, 6)}…`}</b>
              <small>{p.lastSent ? when(p.lastSent) : ''}</small>
            </button>
          ))}
          <button type="button" onClick={() => open({ k: 'people' }, -1)}>
            <i className="new">
              <svg viewBox="0 0 16 16" aria-hidden>
                <path d="M8 3.500v9M3.500 8h9" />
              </svg>
            </i>
            <b>New</b>
            <small />
          </button>
        </div>
      </Pane>
      <Pane label="Money you moved">
        <Title>Money you moved</Title>
        {done.map((m) => (
          <Line
            key={m.id}
            className="thin"
            to={{ k: 'move', id: m.id }}
            face={<FaceOf m={m} />}
            name={outcomeOf(m).line}
            b={<span className="dim">{when(m.endedAt!)}</span>}
          />
        ))}
        {done.length
          ? null
          : came(plug).map((e) => (
              <Line
                key={e.id}
                className="thin"
                to={{ k: 'line', id: e.id }}
                face={<Sign of={e.what === 'deposit' ? 'in' : 'out'} />}
                name={saidOf(e.words)}
                b={<span className="dim">{when(e.at)}</span>}
              />
            ))}
        {done.length || came(plug).length ? null : <Why what="What moved" of={[plug.money?.moves]} none="No money has moved yet." />}
      </Pane>
      <div className="home-end" />
    </div>
  );
}
