/** Follow a trader, on the phone: the field, the two ends, why, and only then what it is made of. */
import { useRef, type JSX, type ReactNode } from 'react';
import type { Plug } from '../../plug.ts';
import type { FollowPart } from '../../plug/follow.ts';
import { FOLLOW_TITLE } from '../../base/follow-of.ts';
import { Pane } from '../phone/pool.tsx';
import { Worth } from './chart.tsx';
import {
  Acts,
  Ahead,
  Answer,
  Anyway,
  Ask,
  Bridge,
  Costs,
  Drawn,
  Examples,
  Facts,
  Failed,
  Lines,
  Looks,
  NoAddress,
  Paid,
  Quiet,
  Reading,
  Starts,
  useDrawn,
  useTop,
  Whose,
} from './parts.tsx';
import { Begin, Offer, Runs } from './copy.tsx';
import { useCopy } from './copy-state.ts';
import { COPY_TITLE } from './copy-words.ts';
import { useFollow } from './state.ts';
import { AHEAD, DRAWN, ELSEWHERE, factsOf, slowerWords } from './words.ts';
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
    c = useCopy(part, f),
    drawn = useDrawn(part),
    list = useRef<HTMLDivElement>(null),
    top = useTop(f.at ?? f.example);
  return (
    <main className="fo" data-open ref={top}>
      <Way back={back} />
      <Pane className="fo-top">
        <Ask follow={f} phone />
        <NoAddress follow={f} picks drawn={drawn} toAll={() => list.current?.scrollIntoView?.({ block: 'start' })} />
      </Pane>
      {/* What trades for them now comes before the days that are over. */}
      {c?.view === 'copy' && c.copy ? (
        <Part name={c.isOn ? 'You follow them' : 'You followed them'}>
          <Runs key={c.copy.id} copying={c} copy={c.copy} />
        </Part>
      ) : null}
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
            {whole ? <Facts of={factsOf(whole)} /> : anyway ? <Anyway of={anyway} why={a.cannot} /> : null}
            {c ? <Offer copying={c} phone /> : null}
          </>
        ) : null}
        {now && !f.begins ? <Acts key={now.id} follow={f} look={now} /> : null}
      </Pane>
      {c?.view === 'form' ? (
        <Part name={COPY_TITLE}>
          <Begin key={c.look.id} copying={c} />
        </Part>
      ) : null}
      {now && s?.is === 'reading' && !f.begins ? (
        <Part name={AHEAD}>
          <Ahead look={now} />
        </Part>
      ) : null}
      {a && !whole && now ? (
        <Part name={AHEAD}>
          <Ahead look={now} />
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
          <Part name={slowerWords(whole)}>
            <Costs look={now} answer={whole} />
          </Part>
          <Part name="What you would have paid">
            <Paid answer={whole} />
          </Part>
        </>
      ) : null}
      <Part name="Whom you looked at">
        <Looks follow={f} copies={part.copies} />
      </Part>
      {drawn ? (
        <div ref={list}>
          <Part name={DRAWN}>
            <Drawn follow={f} of={drawn} />
            <p className="words">Somebody else? {ELSEWHERE}</p>
          </Part>
        </div>
      ) : null}
      {f.rows.length < 3 && !f.example ? (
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
      <Quiet copies={part.copies} />
    </main>
  );
}
