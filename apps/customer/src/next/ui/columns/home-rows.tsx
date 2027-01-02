/** The rows of what comes next, what everything is made of and what happened. No first picture has one: they come with the page that lists them. */
import { memo, type JSX } from 'react';
import type { Line } from '../../plug/money.ts';
import type { Dec, MarketId } from '../../plug.ts';
import { listedLine } from './cents-of.ts';
import { tone } from './figure.ts';
import { Brings, shareText, useShares, type Soon } from './home.tsx';
import { Away, Face, Left, Price, WaitsAt } from './kit.tsx';
import { Part, Row, Since as Since0 } from './pieces.tsx';
import { Word, useAt } from './times.tsx';

/** Coins in their own colour, so that the bar and the logos below it say the same. */
const COLORS: Record<string, string> = {
  USDC: '#2775ca',
  BTC: '#f7931a',
  ETH: '#7b8fe8',
  SOL: '#9d6bff',
  LINK: '#335dd2',
  XRP: '#aab4b8',
  SUI: '#4da2ff',
  AVAX: '#e84142',
  AAVE: '#a08bd8',
  ADA: '#3468d1',
  DOGE: '#c2a633',
  NEAR: '#00c08b',
  UNI: '#ff4b9b',
  DOT: '#e6007a',
  HYPE: '#72e0c4',
};
export function SoonRow({ x }: { x: Soon }): JSX.Element {
  return (
    <Row
      id={x.id}
      to={x.page}
      face={x.face}
      name={x.name}
      {...(x.at && x.market ? { a: <WaitsAt market={x.market} at={x.at} /> } : {})}
      b={<Brings x={x} />}
      c={x.late ? 'late' : x.until ? <Left to={x.until} /> : x.market && x.at ? <Away id={x.market} to={x.at} /> : ''}
    />
  );
}
/** `still`: in a form or a review it always says how things are now, wherever the line stands. */
export function MadeOf({ mine, still }: { mine?: string; still?: true }): JSX.Element {
  const all = useShares(),
    most = all[0]?.v ?? 1;
  return (
    <>
      <Part name={still ? 'Allocation' : <Word now="Allocation" then="Past allocation" would="Projected allocation" />} c="share" />
      {all.map((x) => (
        <Made1
          key={x.id}
          still={!!still}
          id={x.id}
          name={x.name}
          mine={x.id === mine}
          bar={x.tenths === null ? 0 : (x.v / most) * 100}
          share={shareText(x)}
        />
      ))}
    </>
  );
}
function Made1({
  id,
  name,
  mine,
  still,
  bar,
  share,
}: {
  id: string;
  name: string;
  mine: boolean;
  still: boolean;
  bar: number;
  share: string;
}): JSX.Element {
  const at = useAt((t) => {
      const v = t.of(id),
        m = t.made();
      return !m || !v ? '' : `${((v / m.most) * 100).toFixed(1)}|${((v / m.sum) * 100).toFixed(1)}%`;
    }),
    s = still ? null : at,
    [b, c] = s === null ? [bar, share] : s ? [Number(s.split('|')[0]), s.split('|')[1]] : [0, ''];
  return (
    <div className={`row madeof${mine ? ' mine' : ''}`}>
      <Face of={id} />
      <span className="name">{name}</span>
      <span className="bar">
        <i style={{ width: b ? `${Math.max(1, b)}%` : 0, background: COLORS[id] ?? '#7a8486' }} />
      </span>
      <span className="n c">{c || '–'}</span>
    </div>
  );
}
export const SinceMoved = memo(function SinceMoved({
  id,
  main,
  name,
  share,
  from,
}: {
  id: string;
  main: MarketId;
  name: string;
  share: boolean;
  from: Dec;
}): JSX.Element {
  return (
    <Row
      id={`since:${id}`}
      to={{ k: 'coin', id }}
      face={<Face of={id} share={share} />}
      name={name}
      a={<Price id={main} />}
      b=""
      c={<Since0 id={main} from={from} />}
    />
  );
});
/** What something brought. An order that only opened has cost its fee and lost nothing: it stays quiet. */
export function Made({
  what,
  words,
  amount,
  coin,
  savings,
}: {
  what: Line['what'];
  words: string;
  amount: Dec | null;
  /** `inCoin`: what moved, where it was no dollars. */ coin?: string | null;
  savings?: true | undefined;
}): JSX.Element {
  return coin ? (
    <span className="old">{coin}</span>
  ) : amount ? (
    <span className={what === 'transfer' || /opened|increased|bought|sold/.test(words) ? 'old' : tone(amount)}>
      {listedLine({ what, ...(savings ? { savings } : {}) }, amount, what !== 'transfer')}
    </span>
  ) : (
    <></>
  );
}
