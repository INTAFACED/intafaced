/** Test an idea, on the phone. One thing after another under the thumb: the field, what was understood, the answer, and only then what it is made of. */
import { useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import type { Plug } from '../../plug.ts';
import type { LabPart, LabResult } from '../../plug/lab.ts';
import { useLive } from '../../base/use-live.ts';
import { known } from '../columns/trail.ts';
import { Pane } from '../phone/pool.tsx';
import { LabChart, Past } from './chart.tsx';
import {
  Answer,
  Asks,
  Copy,
  costHead,
  Costs,
  Elsewhere,
  Examples,
  Failed,
  Forget,
  Go,
  Gone,
  Hurts,
  Ideas,
  Kept,
  land,
  Longer,
  Missing,
  Numbers,
  Named,
  Refused,
  Say,
  Trades,
  Tries,
  Trust,
  Understood,
  useOpened,
  Versus,
  Waiting,
  whyOf,
  Wrote,
} from './parts.tsx';
import { NOT_YET } from '../../base/known.ts';
import { useKept } from '../columns/kept.ts';
import {
  Against,
  AloneList,
  Compared,
  Did,
  Everything,
  hasAlone,
  LeftOut,
  Limits,
  listName,
  Offer,
  RunHead,
  RunSaid,
  RunTrades,
  Unexplained,
  Start,
  StopIt,
} from './alone/parts.tsx';
import { useAlone, type Alone } from './alone/state.ts';
import { useLab, useTurn, type Lab } from './state.ts';
import { asNamed } from '../../base/as-named.ts';
import { brokeWords, countOf, missedWords, numbersSaid } from './words.ts';
import { isDone, knowOf } from './alone/words.ts';
import './lab.css';
import './alone/alone.css';

export interface LabPhoneProps {
  readonly plug: Plug;
  readonly back: () => void;
  readonly door: () => void;
}
const Part = ({ name, more, children }: { name: string; more?: ReactNode; children: ReactNode }): JSX.Element => (
  <Pane>
    <div className="ttl">
      <h2>{name}</h2>
      {more ? <span className="dim">{more}</span> : null}
    </div>
    {children}
  </Pane>
);

export function LabPhone({ plug, back, door }: LabPhoneProps): JSX.Element {
  return plug.lab ? (
    <Whose plug={plug} part={plug.lab} back={back} door={door} />
  ) : (
    <main className="lab" data-open>
      <Way back={back} />
      <Pane>
        <p className="words lab-alone">Ideas can’t be tested where this app runs now.</p>
      </Pane>
    </main>
  );
}
const Whose = (all: { plug: Plug; part: LabPart; back: () => void; door: () => void }): JSX.Element => (
  <Room key={useTurn(all.part)} {...all} />
);
const Way = ({ back, name = '← Home', children }: { back: () => void; name?: string; children?: ReactNode }): JSX.Element => (
  <header className="lab-way">
    <button type="button" className="back-to" onClick={back}>
      {name}
    </button>
    <span>{children}</span>
  </header>
);

function Room({ plug, part, back, door }: { plug: Plug; part: LabPart; back: () => void; door: () => void }): JSX.Element {
  const alone = useAlone(plug),
    lab = useLab(plug, part, door, () => alone.look(null)),
    { view } = alone,
    page = view && `${view.is}${'id' in view ? view.id : ''}`,
    top = useRef<HTMLElement>(null),
    asked = lab.draft?.id ?? lab.no?.words ?? null;
  useOpened(top, `${page}:${lab.at}`, view?.is === 'start');
  // Every answer begins at its first line, also when it was asked for from the foot of the last one.
  useEffect(() => {
    const room = top.current?.closest('.room');
    if (room) room.scrollTop = 0;
  }, [lab.at, page]);
  // The comparison stands above the tries it was asked for from.
  const beside = lab.other?.state.is === 'done' ? lab.other.id : null;
  useEffect(() => {
    if (beside) top.current?.querySelector('.lab-versus')?.previousElementSibling?.scrollIntoView({ block: 'start' });
  }, [beside]);
  // What was understood comes up over the keyboard, which is no longer needed.
  useEffect(() => {
    if (!asked || lab.at) return;
    (document.activeElement as HTMLElement | null)?.blur();
    land(top.current?.querySelector<HTMLElement>('.lab-asks h3, .lab-back h3') ?? null);
    // With an idea of the lab's in the field, their own words come first: the two are there to be compared.
    const own = top.current?.querySelector('.lab-wrote');
    if (own) own.scrollIntoView({ block: 'start' });
    else top.current?.querySelector('.lab-back, .lab-asks')?.scrollIntoView({ block: 'nearest' });
  }, [asked, lab.at]);
  // Why a press did nothing stands above the chart, screens away from the coins and numbers at the foot.
  const { no } = lab;
  useEffect(() => {
    if (no && lab.at) top.current?.querySelector('.lab-no')?.scrollIntoView({ block: 'center' });
  }, [no, lab.at]);
  // A wait of minutes stands where they look, and not under what they have read.
  const isLong = lab.waits !== null && !lab.at;
  useEffect(() => {
    if (isLong) top.current?.querySelector('.lab-longer')?.scrollIntoView({ block: 'center' });
  }, [isLong]);
  return (
    <main className={`lab ${view?.is === 'run' ? 'answered trading' : lab.at || view ? 'answered' : 'asking'}`} data-open ref={top}>
      {view?.is === 'all' ? (
        <>
          <Way back={() => alone.look(null)} name="← Back">
            What trades without you
          </Way>
          <Pane className="lab-hero">
            <Everything alone={alone} plug={plug} />
          </Pane>
          {alone.list?.length ? (
            <Part name="Your ideas at work">
              <AloneList alone={alone} most={8} stops={false} />
            </Part>
          ) : null}
        </>
      ) : view?.is === 'run' ? (
        <Trading lab={lab} alone={alone} />
      ) : lab.at ? (
        <Answered lab={lab} alone={alone} />
      ) : (
        <Asking lab={lab} alone={alone} back={back} />
      )}
    </main>
  );
}
/** An idea at work. What stops it stays under the thumb, however far somebody has read. */
function Trading({ lab, alone }: { lab: Lab; alone: Alone }): JSX.Element {
  const { run } = alone,
    result = known(alone.result),
    t = known(useLive(useKept([lab.part, run?.test], () => (run?.test ? lab.part.test(run.test) : NOT_YET)))),
    r = t?.state.is === 'done' ? t.state.result : null;
  return (
    <>
      <Way back={() => alone.look(null)} name="← Back">
        {run?.test ? (
          <button type="button" className="press quiet" onClick={() => lab.open(run.test!)}>
            See its test
          </button>
        ) : null}
      </Way>
      <Pane className="lab-hero">
        {run ? (
          <>
            <p className="lab-said">
              <Named words={run.name} coin={run.coin} />
            </p>
            <RunHead run={run} result={result} />
            <Against result={result} test={r} isOver={isDone(run)} phone />
          </>
        ) : (
          <p className="words">{whyOf(alone.runs, 'Reading what it does.') ?? 'It isn’t there any more.'}</p>
        )}
      </Pane>
      {run ? (
        <>
          {result && t && r ? (
            <Part name="Beside its test">
              <Compared run={run} result={result} test={t} of={r} />
            </Part>
          ) : null}
          <Part name={run.state === 'over' ? 'What it was allowed to lose' : 'What it may lose'}>
            <Limits run={run} />
          </Part>
          <Part
            name="Every trade"
            more={result && result.won + result.lost > 0 ? `${result.won} of ${result.won + result.lost} made money` : null}
          >
            <RunTrades result={result} isOver={run.state === 'over'} />
            <Unexplained result={result} />
          </Part>
          <Part name="What it did">
            <Did run={run} money={alone.startedWith(run)} />
          </Part>
          <Part name="What it left out, and why">
            <LeftOut result={result} />
          </Part>
          <footer className="alone-foot">
            <RunSaid alone={alone} run={run} />
            <div>
              <StopIt alone={alone} run={run} lab={lab} />
            </div>
          </footer>
        </>
      ) : null}
    </>
  );
}
function Asking({ lab, alone, back }: { lab: Lab; alone: Alone; back: () => void }): JSX.Element {
  const name = lab.nameOf(lab.coin),
    past = useLive(lab.past),
    line = known(past),
    all = known(lab.ideas);
  return (
    <>
      <Way back={back}>
        <h2 tabIndex={-1}>Test an idea</h2>
      </Way>
      <Pane className="lab-hero">
        <Say lab={lab} placeholder="Say it in your own words" />
        <Wrote lab={lab} />
        {lab.pine ? <Missing lab={lab} /> : null}
        {lab.no ? <Asks no={lab.no} lab={lab} /> : null}
        {lab.draft ? (
          <Understood
            draft={lab.draft}
            lab={lab}
            foot={
              <button type="button" className="press quiet" onClick={() => lab.say(lab.text)}>
                No
              </button>
            }
          />
        ) : lab.no?.understood ? null : (
          <Go lab={lab} name={name} />
        )}
        <Gone lab={lab} />
      </Pane>
      {hasAlone(alone) && !lab.draft && !lab.no ? (
        <Part name={listName(alone)}>
          <AloneList alone={alone} />
        </Part>
      ) : null}
      {/* Whoever comes back comes for their own. */}
      {all?.length || lab.unfinished || lab.goesOn ? (
        <Part name="Your ideas">
          <Ideas lab={lab} />
        </Part>
      ) : null}
      {lab.draft || lab.no ? null : (
        <Part name="Or begin with one of these">
          <Examples lab={lab} most={3} />
        </Part>
      )}
      {lab.draft ? null : (
        <Part name={`${name}, day by day`}>
          {line && line.length > 1 ? <Past line={line} phone /> : <p className="words">{whyOf(past, 'Reading its past prices.')}</p>}
        </Part>
      )}
    </>
  );
}

/** What an answer warns of beside its verdict. The form says the verdict itself. */
function Heeds({ result }: { result: LabResult }): JSX.Element | null {
  const all = [brokeWords(result), missedWords(result)].filter((one) => one !== null);
  return all.length ? (
    <div className="lab-answer">
      {all.map((one) => (
        <p key={one} className="lab-heed">
          {one}
        </p>
      ))}
    </div>
  ) : null;
}
function Answered({ lab, alone }: { lab: Lab; alone: Alone }): JSX.Element {
  const t = lab.now,
    r = t?.state.is === 'done' ? t.state.result : null,
    rows = known(lab.rows) ?? [],
    name = t ? lab.nameOf(t.coin) : '',
    { idea, other } = lab,
    kept = t && t.coin === idea?.coin && t.kind === 'try' && idea.kept.state !== 'none' ? idea.kept : null,
    b = other?.state.is === 'done' ? other.state.result : null,
    all = known(lab.ideas) ?? [];
  // While they say how much it may use, nothing else asks for them. How much it can hurt stays, because the limits are chosen by it.
  if (t && r && alone.view?.is === 'start' && alone.view.test === t.id)
    return (
      <>
        <Way back={() => alone.look(null)} name="← Its test">
          Let it trade
        </Way>
        <Pane className="lab-hero">
          <p className="lab-said">
            <Named words={t.name} coin={t.coin} />
          </p>
          {/* What the test found stands in the form, beside the yes to it. Said twice, it only pushes the amounts off the screen. */}
          {knowOf(r, rows) ? <Heeds result={r} /> : <Answer test={t} result={r} name={name} lab={lab} brief />}
          <Start alone={alone} lab={lab} test={t} result={r} phone />
        </Pane>
        <Part name="How much its test could hurt" more={`with ${asNamed(r.start)}`}>
          <Hurts result={r} />
        </Part>
      </>
    );
  return (
    <>
      <Way back={() => lab.fresh()} name={lab.hasLater ? '← What you wrote' : '← New idea'}>
        {t && r ? <Copy test={t} result={r} name={name} send /> : null}
      </Way>
      <Pane className="lab-hero">
        {t ? (
          <p className="lab-said">
            <Named words={t.name} coin={t.coin} />
            {t.apart.length ? <b> now with {numbersSaid(t.apart)}</b> : null}
          </p>
        ) : null}
        {t && r ? (
          <Answer test={t} result={r} name={name} lab={lab} />
        ) : t?.state.is === 'failed' ? (
          <Failed words={t.state.words} ours={t.state.ours} lab={lab} />
        ) : (
          <Waiting test={t} lab={lab} />
        )}
        {lab.waits && lab.busy !== 'also' ? <Longer wait={lab.waits} name={name} /> : null}
        <Refused lab={lab} coin={t?.coin} />
        {t && r && !lab.no?.loses?.length ? <Offer alone={alone} lab={lab} test={t} result={r} /> : null}
        {t && r ? (
          <LabChart
            key={t.id}
            result={r}
            coin={t.coin}
            from={t.from}
            until={t.until}
            beside={other && b ? { name: `Try ${other.nr}`, result: b } : null}
            kept={kept ? { until: kept.until, children: null } : null}
            phone
          />
        ) : t?.state.is === 'failed' ? null : (
          <div className="lab-chart" />
        )}
      </Pane>
      {t && r && other && b ? (
        <Part
          name="Side by side"
          more={
            <button type="button" className="press quiet" onClick={() => lab.compare(null)}>
              Close
            </button>
          }
        >
          <Versus tests={[t, other]} a={r} b={b} />
        </Part>
      ) : null}
      {t && r ? (
        <Part name="Was it more than luck?">
          <Trust result={r} test={t} />
        </Part>
      ) : null}
      {t && t.kind === 'try' && t.state.is !== 'running' ? (
        <Part name="Change a number">
          <Numbers lab={lab} test={t} />
          {rows.length > 1 ? <Tries lab={lab} rows={rows} /> : null}
          {t.words === null ? null : (
            <button type="button" className="item lab-words" onClick={() => lab.fresh(t.words!, t.idea)}>
              Change the words
            </button>
          )}
          <Forget lab={lab} />
        </Part>
      ) : null}
      {t && r ? (
        <>
          {kept && idea ? (
            <Pane className="lab-later">
              <Kept lab={lab} idea={idea} test={t} row={rows.find((one) => one.kind === 'final') ?? null} />
            </Pane>
          ) : null}
          <Part name="Where the money went" more={costHead(r)}>
            <Costs result={r} test={t} />
          </Part>
          <Part name="How much it can hurt">
            <Hurts result={r} />
          </Part>
          {t.kind === 'try' ? (
            <Part name="The same idea on other coins">
              <Elsewhere lab={lab} test={t} />
            </Part>
          ) : null}
          <Every r={r} />
        </>
      ) : null}
      {all.length > 1 ? (
        <Part name="Your ideas">
          <Ideas lab={lab} on={t?.idea ?? null} />
        </Part>
      ) : null}
      {t && r ? <p className="words dim lab-end">{t.notAPromise}</p> : null}
    </>
  );
}
const FIRST = 8;
function Every({ r }: { r: LabResult }): JSX.Element {
  const [whole, open] = useState(false);
  return (
    <Part name="Every trade" more={r.trades ? `${r.won} of ${r.trades} made money` : null}>
      <Trades result={r} most={whole ? Infinity : FIRST} />
      {!whole && r.list.length > FIRST ? (
        <button type="button" className="item lab-words" onClick={() => open(true)}>
          {`Show the other ${countOf(r.list.length - FIRST, 'trade')}`}
        </button>
      ) : null}
    </Part>
  );
}
