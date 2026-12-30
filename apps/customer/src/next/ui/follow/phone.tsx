/** Follow a trader, on the phone: the field, the two ends, why, and only then what it is made of. */
import type { JSX, ReactNode } from 'react';
import type { Plug } from '../../plug.ts';
import type { FollowPart } from '../../plug/follow.ts';
import { FOLLOW_TITLE } from '../../base/follow-of.ts';
import { Pane } from '../phone/pool.tsx';
import { Worth } from './chart.tsx';
import {
  Acts,
  Answer,
  Anyway,
  Ask,
  Bridge,
  BridgeAhead,
  Costs,
  Examples,
  Facts,
  Failed,
  Lines,
  Looks,
  Paid,
  Quiet,
  Reading,
  Starts,
  useTop,
  Whose,
} from './parts.tsx';
import { useFollow } from './state.ts';
import { factsOf } from './words.ts';
import './follow.css';

export interface FollowPhoneProps {
  readonly plug: Plug;
  readonly back: () => void;
  readonly door: () => void;
}
const Part = ({ name, children }: { name: string; children: ReactNode }): JSX.Element => (
  <Pane>
    <div className="ttl">
      <h2>{name}</h2>
    </div>
    {children}
  </Pane>
);
const Way = ({ back }: { back: () => void }): JSX.Element => (
  <header className="fo-back">
    <button type="button" className="back-to" onClick={back}>
      ← Home
    </button>
    <h1>{FOLLOW_TITLE}</h1>
  </header>
);

export function FollowPhone({ plug, back, door }: FollowPhoneProps): JSX.Element {
  return plug.follow ? (
    <Room plug={plug} part={plug.follow} back={back} door={door} />
  ) : (
    <main className="fo" data-open>
      <Way back={back} />
      <Pane>
        <p className="words">Traders can’t be read where this app runs now.</p>
      </Pane>
    </main>
  );
}

function Room({ plug, part, back, door }: { plug: Plug; part: FollowPart; back: () => void; door: () => void }): JSX.Element {
  const f = useFollow(plug, part, door),
    { now } = f,
    s = now?.state,
    a = s?.is === 'ready' ? s.answer : null,
    whole = a?.between ? a : null,
    anyway = s?.is === 'ready' ? s.anyway : null,
    top = useTop(f.at ?? f.example);
  return (
    <main className="fo" data-open ref={top}>
      <Way back={back} />
      <Pane className="fo-top">
        <Ask follow={f} phone />
      </Pane>
      <Pane className="fo-hero">
        {now ? <Whose follow={f} look={now} /> : null}
        {!now || f.begins ? (
          <p className="words fo-none">{f.look.is === 'unknown' ? f.look.why : 'Opening what you looked at last.'}</p>
        ) : s?.is === 'reading' ? (
          <Reading look={now} state={s} />
        ) : s?.is === 'failed' ? (
          <Failed follow={f} why={s.why} />
        ) : a ? (
          <>
            <Answer follow={f} look={now} answer={a} />
            {whole ? <Facts of={factsOf(whole)} /> : anyway ? <Anyway of={anyway} /> : null}
          </>
        ) : null}
        {now && !f.begins ? <Acts key={now.id} follow={f} look={now} /> : null}
      </Pane>
      {now && s?.is === 'reading' && !f.begins ? (
        <Part name="What will come off it">
          <BridgeAhead look={now} soFar={s.soFar} />
        </Part>
      ) : null}
      {a && !whole && now ? (
        <Part name="What would have come off it">
          <BridgeAhead look={now} soFar={anyway} yours="Nobody can say" />
        </Part>
      ) : null}
      {whole && now ? (
        <>
          <Part name="From theirs to yours">
            <Bridge look={now} answer={whole} />
          </Part>
          <Part name="Your money, day by day">
            <Worth key={now.id} answer={whole} phone />
          </Part>
          <Part name="Begun on another day">
            <Starts key={now.id} answer={whole} />
          </Part>
          <Part name="If you were slower, at worst">
            <Costs look={now} answer={whole} />
          </Part>
          <Part name="What you would have paid">
            <Paid answer={whole} />
          </Part>
        </>
      ) : null}
      <Part name="Whom you looked at">
        <Looks follow={f} />
      </Part>
      {f.rows.length < 3 ? (
        <Part name="What you get, on made-up traders">
          <Examples follow={f} />
        </Part>
      ) : null}
      {a ? (
        <Part name="What nobody can know">
          <Lines of={a.unknown} />
        </Part>
      ) : null}
      {a?.assumed.length ? (
        <Part name="What this rests on">
          <Lines of={a.assumed} />
        </Part>
      ) : null}
      <Quiet />
    </main>
  );
}
