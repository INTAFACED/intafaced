/** Follow a trader, on a laptop and on a very wide screen. The field stands at the top in every state, and what lies under it is one trader. */
import type { JSX } from 'react';
import type { Plug } from '../../plug.ts';
import type { FollowPart } from '../../plug/follow.ts';
import { FOLLOW_TITLE } from '../../base/follow-of.ts';
import { Title } from '../glass/parts.tsx';
import { Pane } from '../glass/pool.tsx';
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
  Whose,
} from './parts.tsx';
import { useFollow } from './state.ts';
import { factsOf } from './words.ts';
import './follow.css';

export interface FollowProps {
  readonly plug: Plug;
  readonly door: () => void;
}
export function FollowRoom({ plug, door }: FollowProps): JSX.Element {
  return plug.follow ? (
    <Room plug={plug} part={plug.follow} door={door} />
  ) : (
    <main className="fo" data-open>
      <Pane className="fo-hero">
        <p className="words">Traders can’t be read where this app runs now.</p>
      </Pane>
    </main>
  );
}

function Room({ plug, part, door }: { plug: Plug; part: FollowPart; door: () => void }): JSX.Element {
  const f = useFollow(plug, part, door),
    { now } = f,
    s = now?.state,
    a = s?.is === 'ready' ? s.answer : null,
    whole = a?.between ? a : null,
    anyway = s?.is === 'ready' ? s.anyway : null;
  return (
    <main className={`fo${whole ? ' whole' : ''}`} data-open data-rolls>
      <Pane className="fo-top" label={FOLLOW_TITLE}>
        <h1>{FOLLOW_TITLE}</h1>
        <Ask follow={f} />
      </Pane>
      <Pane className="fo-hero">
        {now ? (
          <header className="fo-whose">
            <Whose follow={f} look={now} />
            <Acts key={now.id} follow={f} look={now} />
          </header>
        ) : null}
        {!now || f.begins ? (
          <p className="words fo-none">{f.look.is === 'unknown' ? f.look.why : 'Opening what you looked at last.'}</p>
        ) : s?.is === 'reading' ? (
          <>
            <Reading look={now} state={s} />
            <BridgeAhead look={now} soFar={s.soFar} />
          </>
        ) : s?.is === 'failed' ? (
          <Failed follow={f} why={s.why} />
        ) : a ? (
          <>
            <Answer follow={f} look={now} answer={a} />
            {whole ? (
              <>
                <Facts of={factsOf(whole)} />
                <Bridge look={now} answer={whole} />
              </>
            ) : (
              <>
                {anyway ? <Anyway of={anyway} /> : null}
                <BridgeAhead look={now} soFar={anyway} yours="Nobody can say" />
              </>
            )}
          </>
        ) : null}
      </Pane>
      {whole && now ? (
        <>
          <Pane className="fo-days">
            <Title>Your money, day by day</Title>
            <Worth key={now.id} answer={whole} />
          </Pane>
          <Pane className="fo-begun">
            <Title>Begun on another day</Title>
            <Starts key={now.id} answer={whole} />
          </Pane>
          <Pane className="fo-cost">
            <Title>If you were slower, at worst</Title>
            <div className="list">
              <Costs look={now} answer={whole} />
              <h3>What you would have paid</h3>
              <Paid answer={whole} />
            </div>
          </Pane>
        </>
      ) : null}
      <div className="fo-side">
        <Pane className="fo-mine">
          <Title>Whom you looked at</Title>
          <div className="list">
            <Looks follow={f} />
            {f.rows.length < 3 ? (
              <>
                <h3>What you get, on made-up traders</h3>
                <Examples follow={f} />
              </>
            ) : null}
          </div>
        </Pane>
        {a ? (
          <Pane className="fo-unknown">
            <Title>What nobody can know</Title>
            <div className="list">
              <Lines of={a.unknown} />
            </div>
          </Pane>
        ) : null}
        {a?.assumed.length ? (
          <Pane className="fo-given">
            <Title>What this rests on</Title>
            <div className="list">
              <Lines of={a.assumed} />
            </div>
          </Pane>
        ) : null}
        <Quiet />
      </div>
    </main>
  );
}
