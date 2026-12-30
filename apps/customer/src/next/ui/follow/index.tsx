/** Follow a trader, on a laptop and on a very wide screen. The field stands at the top in every state, and what lies under it is one trader. */
import type { JSX } from 'react';
import type { Plug } from '../../plug.ts';
import type { FollowPart } from '../../plug/follow.ts';
import { FOLLOW_TITLE } from '../../base/follow-of.ts';
import { useLive } from '../../base/use-live.ts';
import { known } from '../columns/trail.ts';
import { Title } from '../glass/parts.tsx';
import { Pane } from '../glass/pool.tsx';
import { Worth } from './chart.tsx';
import {
  Acts,
  Ahead,
  Answer,
  Anyway,
  Ask,
  Bridge,
  Costs,
  Examples,
  Facts,
  Failed,
  Fit,
  Looks,
  Paid,
  Quiet,
  Reading,
  Starts,
  Whose,
} from './parts.tsx';
import { useFollow, type Follow } from './state.ts';
import { AHEAD, factsOf, slowerWords } from './words.ts';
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

/**
 * While somebody waits, an answer about a made-up trader stands under it: the picture on a laptop, all of it on a very wide screen. Nobody waits for a
 * surprise. Never under an answer: beside "nobody can say" a gain of somebody who doesn't exist would be the only figure in sight.
 */
function Sample({ follow: f, part }: { follow: Follow; part: FollowPart }): JSX.Element | null {
  const look = known(useLive(part.example('holder'))),
    a = look?.state.is === 'ready' ? look.state.answer : null,
    made: Follow = { ...f, example: 'holder' };
  return look && a?.between ? (
    <Pane className="fo-sample">
      <header className="fo-whose">
        <Whose follow={made} look={look} />
      </header>
      <Answer follow={made} look={look} answer={a} />
      <Facts of={factsOf(a)} />
      <Worth answer={a} />
      <Bridge look={look} answer={a} />
    </Pane>
  ) : null;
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
            <Title>{AHEAD}</Title>
            <Ahead look={now} />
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
                {anyway ? <Anyway of={anyway} why={a.cannot} /> : null}
                <Title>{AHEAD}</Title>
                <Ahead look={now} />
              </>
            )}
          </>
        ) : null}
      </Pane>
      {now && s?.is === 'reading' && !f.begins ? <Sample follow={f} part={part} /> : null}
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
            <Title>{slowerWords(whole)}</Title>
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
            <Fit of={a.unknown} />
          </Pane>
        ) : null}
        {a?.assumed.length ? (
          <Pane className="fo-given">
            <Title>What this rests on</Title>
            <Fit of={a.assumed} />
          </Pane>
        ) : null}
        <Quiet />
      </div>
    </main>
  );
}
