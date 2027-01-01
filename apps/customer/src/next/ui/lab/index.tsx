/** Backtest an idea, on a laptop and on a very wide screen. One page that changes: the field, what was understood, and the answer. */
import { useRef, type JSX } from 'react';
import type { Plug } from '../../plug.ts';
import type { LabPart } from '../../plug/lab.ts';
import { ManualMark } from '../../base/manual-mark.tsx';
import { useLive } from '../../base/use-live.ts';
import { known } from '../columns/trail.ts';
import { Title } from '../glass/parts.tsx';
import { Pane } from '../glass/pool.tsx';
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
import { isDone } from './alone/words.ts';
import { useLab, useTurn, type Lab } from './state.ts';
import { EXAMPLES, numbersSaid } from './words.ts';
import './lab.css';
import './alone/alone.css';

export interface LabProps {
  readonly plug: Plug;
  readonly door: () => void;
}
export function LabRoom({ plug, door }: LabProps): JSX.Element {
  return plug.lab ? <Whose plug={plug} part={plug.lab} door={door} /> : <Without />;
}
const Whose = (all: { plug: Plug; part: LabPart; door: () => void }): JSX.Element => <Room key={useTurn(all.part)} {...all} />;
const Without = (): JSX.Element => (
  <main className="lab" data-open>
    <Pane className="lab-hero">
      <p className="words">Ideas can’t be tested where this app runs now.</p>
    </Pane>
  </main>
);

function Room({ plug, part, door }: { plug: Plug; part: LabPart; door: () => void }): JSX.Element {
  const alone = useAlone(plug),
    lab = useLab(plug, part, door, () => alone.look(null)),
    { view } = alone,
    room = useRef<HTMLElement>(null);
  useOpened(room, `${view && `${view.is}${'id' in view ? view.id : ''}`}:${lab.at}`, view?.is === 'start');
  if (view?.is === 'all')
    return (
      <main className="lab asking whole" data-open data-rolls ref={room}>
        <Pane className="lab-hero">
          <header className="lab-top">
            <button type="button" className="back-to" onClick={() => alone.look(null)}>
              Back
            </button>
            <p>What trades without you</p>
          </header>
          <Everything alone={alone} plug={plug} />
        </Pane>
        <Mine lab={lab} alone={alone} />
      </main>
    );
  if (view?.is === 'run')
    return (
      <main className="lab answered trading" data-open data-rolls ref={room}>
        <Trading lab={lab} alone={alone} />
      </main>
    );
  // The room is drawn over the same places in every state, so nothing jumps when the answer comes.
  return (
    <main
      className={`lab ${lab.at ? 'answered' : 'asking'}${lab.now?.state.is === 'failed' ? ' failed' : ''}${view?.is === 'start' && view.test === lab.at ? ' starting' : ''}`}
      data-open
      data-rolls
      ref={room}
    >
      {lab.at ? <Answered lab={lab} alone={alone} /> : <Asking lab={lab} alone={alone} />}
    </main>
  );
}
/** What is theirs, beside the page: what trades now stands over what was only tried. */
function Mine({ lab, alone, on }: { lab: Lab; alone: Alone; on?: string | null }): JSX.Element {
  return (
    <div className="lab-mine">
      {hasAlone(alone) ? (
        <Pane className="alone-list">
          <Title>{listName(alone)}</Title>
          <div className="list">
            <AloneList alone={alone} />
          </div>
        </Pane>
      ) : null}
      <Pane className="lab-ideas">
        <Title>Your ideas</Title>
        <div className="list">
          <Ideas lab={lab} on={on ?? null} />
        </div>
      </Pane>
    </div>
  );
}
/** An idea at work: what it made, how it stands beside its test, and the press that ends it. */
function Trading({ lab, alone }: { lab: Lab; alone: Alone }): JSX.Element {
  const { run } = alone,
    result = known(alone.result),
    t = known(useLive(useKept([lab.part, run?.test], () => (run?.test ? lab.part.test(run.test) : NOT_YET)))),
    r = t?.state.is === 'done' ? t.state.result : null;
  return (
    <>
      <Pane className="lab-hero">
        <header className="lab-top">
          <button type="button" className="back-to" onClick={() => alone.look(null)}>
            Back
          </button>
          <p>{run ? <Named words={run.name} coin={run.coin} /> : null}</p>
          <span>
            {run?.test ? (
              <button type="button" className="press quiet" onClick={() => lab.open(run.test!)}>
                View backtest
              </button>
            ) : null}
            {run ? <StopIt alone={alone} run={run} lab={lab} /> : null}
          </span>
        </header>
        {run ? (
          <>
            <RunHead run={run} result={result} />
            <RunSaid alone={alone} run={run} />
            <Against result={result} test={r} each={run.each} isOver={isDone(run)} />
          </>
        ) : (
          <p className="words">{alone.missing}</p>
        )}
      </Pane>
      <div className="lab-side">
        <Pane>
          <Title>Backtest comparison</Title>
          {run && result && t && r ? <Compared run={run} result={result} test={t} of={r} /> : null}
        </Pane>
        <Pane className="lab-luck">
          <Title>Activity</Title>
          <div className="list">{run ? <Did run={run} money={alone.startedWith(run)} /> : null}</div>
        </Pane>
      </div>
      <Pane className="lab-again">
        <Title>{run?.state === 'over' ? 'Previous loss limits' : 'Loss limits'}</Title>
        <div className="list">{run ? <Limits run={run} /> : null}</div>
      </Pane>
      <Pane className="lab-every">
        <Title more={result && result.won + result.lost > 0 ? `${result.won} of ${result.won + result.lost} made money` : undefined}>
          Every trade
        </Title>
        <div className="list">
          <RunTrades result={result} isOver={run?.state === 'over'} />
          <Unexplained result={result} />
        </div>
      </Pane>
      <Pane className="lab-other">
        <Title>Skipped trades</Title>
        <div className="list">
          <LeftOut result={result} />
        </div>
      </Pane>
      <Mine lab={lab} alone={alone} />
    </>
  );
}

function Asking({ lab, alone }: { lab: Lab; alone: Alone }): JSX.Element {
  const name = lab.nameOf(lab.coin);
  return (
    <>
      <Pane className="lab-hero">
        <Title>Backtest an idea</Title>
        <div className="lab-ask-body">
          <Say lab={lab} placeholder={EXAMPLES[0]!.says(lab.coin)} />
          <Wrote lab={lab} />
          {lab.pine ? <Missing lab={lab} /> : null}
          {lab.no ? <Asks no={lab.no} lab={lab} /> : null}
          {lab.draft ? (
            <Understood
              draft={lab.draft}
              lab={lab}
              foot={
                <button type="button" className="press quiet" onClick={() => lab.say(lab.text)}>
                  No, change the words
                </button>
              }
            />
          ) : lab.no?.understood ? null : (
            <Go lab={lab} name={name} />
          )}
          <Gone lab={lab} />
        </div>
      </Pane>
      {lab.draft || lab.no ? null : (
        <Pane className="lab-start">
          <Title>Example strategies</Title>
          <div className="list">
            <Examples lab={lab} />
          </div>
        </Pane>
      )}
      <Pane className="lab-past">
        <Title>{name}, day by day</Title>
        <PastOf lab={lab} />
      </Pane>
      <Mine lab={lab} alone={alone} />
    </>
  );
}

export function PastOf({ lab, phone }: { lab: Lab; phone?: boolean }): JSX.Element {
  const live = useLive(lab.past),
    line = known(live);
  return line && line.length > 1 ? (
    <Past line={line} phone={phone ?? false} />
  ) : (
    <p className="words lab-none">{whyOf(live, 'Loading price history.')}</p>
  );
}

function Answered({ lab, alone }: { lab: Lab; alone: Alone }): JSX.Element {
  const t = lab.now,
    r = t?.state.is === 'done' ? t.state.result : null,
    rows = known(lab.rows) ?? [],
    name = t ? lab.nameOf(t.coin) : '',
    { idea } = lab,
    isRoot = !!t && t.coin === idea?.coin,
    kept = isRoot && t.kind === 'try' && idea && idea.kept.state !== 'none' ? idea.kept : null,
    second = lab.other?.state.is === 'done' ? { name: `Try ${lab.other.nr}`, result: lab.other.state.result } : null,
    starts = alone.view?.is === 'start' && alone.view.test === t?.id;
  return (
    <>
      <Pane className="lab-hero">
        <header className="lab-top">
          <button type="button" className="back-to" onClick={() => lab.fresh()}>
            {lab.hasLater ? 'What you wrote' : 'New idea'}
          </button>
          <p>
            {t ? <Named words={t.name} coin={t.coin} /> : null}
            {t?.apart.length ? <b> now with {numbersSaid(t.apart)}</b> : null}
          </p>
          <span>
            {t && t.words !== null ? (
              <button type="button" className="press quiet" onClick={() => lab.fresh(t.words!, t.idea)}>
                Change the words
              </button>
            ) : null}
            {t && r ? <Copy test={t} result={r} name={name} /> : null}
          </span>
        </header>
        {t && r ? (
          <Answer test={t} result={r} name={name} lab={lab} brief={starts} />
        ) : t?.state.is === 'failed' ? (
          <Failed words={t.state.words} ours={t.state.ours} lab={lab} />
        ) : (
          <Waiting test={t} lab={lab} />
        )}
        {lab.waits && lab.busy !== 'also' ? <Longer wait={lab.waits} name={name} /> : null}
        <Refused lab={lab} coin={t?.coin} />
        {/* While it asks what another idea may lose, it asks nothing else, and the picture keeps its height. */}
        {t && r && !starts && !lab.no?.loses?.length ? <Offer alone={alone} lab={lab} test={t} result={r} /> : null}
        {t && r && starts ? (
          <Start alone={alone} lab={lab} test={t} result={r} />
        ) : t && r ? (
          <LabChart
            key={t.id}
            result={r}
            coin={t.coin}
            from={t.from}
            until={t.until}
            beside={second}
            kept={
              kept && idea
                ? {
                    until: kept.until,
                    children: <Kept lab={lab} idea={idea} test={t} row={rows.find((one) => one.kind === 'final') ?? null} />,
                  }
                : null
            }
          />
        ) : (
          <div className="lab-chart" />
        )}
      </Pane>
      <Side lab={lab} />
      <Pane className="lab-again">
        <Title>{t?.kind === 'final' ? 'Backtest history' : 'Parameters'}</Title>
        {t && t.kind === 'try' ? <Numbers lab={lab} test={t} /> : null}
        <div className="list">
          <Tries lab={lab} rows={rows} />
          <Forget lab={lab} />
        </div>
      </Pane>
      <Pane className="lab-every">
        <Title more={r ? `${r.won} of ${r.trades} made money` : undefined}>Every trade</Title>
        <div className="list">{r ? <Trades result={r} /> : null}</div>
      </Pane>
      <Pane className="lab-other">
        <Title>Other markets</Title>
        <div className="list">
          {t && r && t.kind === 'try' ? <Elsewhere lab={lab} test={t} /> : null}
          {t?.kind === 'final' ? <p className="words">Open a previous backtest to try another market.</p> : null}
        </div>
      </Pane>
      <Mine lab={lab} alone={alone} on={t?.idea ?? null} />
    </>
  );
}
function Side({ lab }: { lab: Lab }): JSX.Element {
  const t = lab.now,
    r = t?.state.is === 'done' ? t.state.result : null,
    o = lab.other,
    b = o?.state.is === 'done' ? o.state.result : null;
  return (
    <div className="lab-side">
      <Pane>
        {t && r && o && b ? (
          <>
            <Title
              more={
                <button type="button" className="press quiet" onClick={() => lab.compare(null)}>
                  Close
                </button>
              }
            >
              Side by side
            </Title>
            <Versus tests={[t, o]} a={r} b={b} />
          </>
        ) : (
          <>
            <Title more={r ? costHead(r) : undefined}>Where the money went</Title>
            {t && r ? <Costs result={r} test={t} /> : null}
          </>
        )}
      </Pane>
      <Pane className="lab-luck">
        <Title>
          Backtest checks <ManualMark page="test-an-idea" what="a backtest" />
        </Title>
        <div className="list">{t && r ? <Trust result={r} test={t} /> : null}</div>
      </Pane>
      <Pane className="lab-hurt">
        <Title>How much it can hurt</Title>
        <div className="list">
          {r ? <Hurts result={r} /> : null}
          {t && r ? <p className="words dim">{t.notAPromise}</p> : null}
        </div>
      </Pane>
    </div>
  );
}
