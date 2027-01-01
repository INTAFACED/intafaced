/** The room of their assistant, once for the laptop and the phone: which job stands in it, how its run does, what it may do and what came before. */
import { useEffect, useState, type JSX, type ReactNode } from 'react';
import { useLive, useNow } from '../../../base/use-live.ts';
import { NOT_YET } from '../../../base/known.ts';
import type { Plug } from '../../../plug.ts';
import type { AssistantInbox, AssistantJob } from '../../../plug/person.ts';
import type { LabPart } from '../../../plug/lab.ts';
import { runState, type AssistantRunState } from '../../../plug/rooms/ai.ts';
import { Sign, useKnown } from '../../columns/kit.tsx';
import { known } from '../../columns/trail.ts';
import { Against, RunHead, RunSaid, StopIt } from '../../lab/alone/parts.tsx';
import { isDone } from '../../lab/alone/words.ts';
import { useAlone, type Alone } from '../../lab/alone/state.ts';
import { Copy } from '../../you/kept/copy.tsx';
import { Letter, useOne } from '../family.tsx';
import { whenOf } from './ask.tsx';
import { Bad } from './idea.tsx';
import { EXPOSED, STOPPED, firstOf, hasCents, ideaOf, isOn, liesWords, limitsOf, lineOf, mayTrade, paymentOf, seenOf } from './state.ts';

/** A run can't begin before its owner agreed to it, so a job without that has none, also while the list of runs can't be read. */
export const runNow = (job: AssistantJob, runs: Alone['runs'], now: number): AssistantRunState =>
  job.stopped || job.ownerSawStart || job.reviewedTest || known(runs)?.some((one) => one.id === job.id)
    ? runState(job, runs, now)
    : 'not_started';
/** The list itself is from a while ago. A run can be unclear in a fresh one too, and then its own words say so. */
export const isOld = (runs: Alone['runs'], now: number): boolean => runs.is === 'old' || ('at' in runs && now - runs.at > 15_000);
/** Another part of this room: one job by its number, or connecting one more. */
export const NEW = 'new';
export function useRoom(plug: Plug, at: string) {
  const keys = useLive(plug.person?.keys ?? NOT_YET),
    inbox = known(keys)?.assistant ?? null,
    said = useLive(inbox?.now ?? NOT_YET),
    alone = useAlone(plug),
    now = useNow(5_000),
    all = known(said),
    runOf = (job: AssistantJob): AssistantRunState => runNow(job, alone.runs, now),
    jobs = all?.jobs ?? [],
    asked = at ? jobs.find((one) => one.id === at) : undefined,
    job = at === NEW ? undefined : (asked ?? firstOf(jobs, runOf, now, (one) => seenOf(one, known(alone.runs)))),
    entry = job ? (known(alone.runs)?.find((one) => one.id === job.id) ?? null) : null,
    { look, view } = alone,
    shown = view?.is === 'run' ? view.id : null,
    wants = entry?.id ?? null;
  useEffect(() => {
    if (shown !== wants) look(wants === null ? null : { is: 'run', id: wants });
  });
  return {
    /** `away`: nobody could say. `shut`: it isn't open here. */
    is: all
      ? all.enabled
        ? ('here' as const)
        : ('shut' as const)
      : known(keys) && !inbox
        ? ('shut' as const)
        : keys.is === 'unknown' || said.is === 'unknown'
          ? ('away' as const)
          : ('loading' as const),
    inbox,
    alone,
    now,
    jobs,
    job,
    entry,
    canStart: all?.canStart === true,
    runOf,
    run: job ? runOf(job) : ('not_started' as const),
  };
}
export type Room = ReturnType<typeof useRoom>;

/** What it made so far, beside its test. */
export function Runs({ room, job, lab, phone }: { room: Room; job: AssistantJob; lab: LabPart; phone: boolean }): JSX.Element | null {
  const { alone, entry, run } = room,
    result = known(alone.result),
    test = useLive(lab.test(entry?.test ?? '')),
    r = entry?.test && test.is === 'known' && test.value.state.is === 'done' ? test.value.state.result : null;
  if (entry)
    return (
      <>
        <RunHead run={entry} result={result} />
        {run === 'never' && job.refused ? (
          <p className="rk-warn">
            Strategy didn’t start · {whenOf(job.refused.at)}. {job.refused.words}
          </p>
        ) : null}
        {'at' in alone.runs && isOld(alone.runs, room.now) ? (
          <p className="rk-warn" role="status">
            This is from {whenOf(new Date(alone.runs.at).toISOString())}. What it does right now can’t be read
            {entry.state === 'over' ? '' : ', and you can stop it all the same'}.
          </p>
        ) : null}
        <RunSaid alone={alone} run={entry} />
        {entry.began ? <Against result={result} test={r} each={entry.each} isOver={isDone(entry)} phone={phone} /> : null}
      </>
    );
  if (!job.stopped) return run === 'unknown' ? <p className="rk-warn">Trading status unknown right now. We keep asking.</p> : null;
  const { at, reason, exposure } = job.stopped;
  return (
    <div className="ai-answer">
      <h2>It stopped {whenOf(at)}</h2>
      <p className="rk-note">
        Stopped because {STOPPED[reason]}. {EXPOSED[exposure?.state ?? 'unknown']}
        {exposure ? ` Last looked at ${whenOf(exposure.at)}.` : ''}
      </p>
    </div>
  );
}
/** The trading account outlives the connection and the page of recent jobs. */
export function Accounts({ room }: { room: Room }): JSX.Element | null {
  const rows = known(room.alone.runs);
  if (!rows)
    return room.alone.runs.is === 'unknown' ? (
      <p role="status" className="rk-warn">
        Can’t read the trading accounts. Check again before starting.
      </p>
    ) : null;
  return (
    <>
      {rows
        .filter(
          (run) =>
            run.id[14] === '8' &&
            run.id !== room.entry?.id &&
            (run.state !== 'over' ||
              run.closing ||
              run.leaving ||
              run.left ||
              !run.holds ||
              run.holds.length ||
              run.unread ||
              (run.worth && hasCents(run.worth))),
        )
        .map((run) => (
          <div className="ai-answer" key={run.id}>
            <strong>{run.name}</strong>
            <p>
              {run.state === 'waiting'
                ? 'Waiting for your wallet.'
                : run.state === 'running'
                  ? 'Automated trading active.'
                  : 'Strategy stopped.'}
              {run.state !== 'waiting'
                ? run.worth === null
                  ? ' Balance unknown.'
                  : ' ' + liesWords(run.worth) + ' in its account.'
                : null}
            </p>
            {isOld(room.alone.runs, room.now) ? (
              <p className="rk-warn">Current balance unavailable. Showing the last known balance.</p>
            ) : null}
            <Stops alone={room.alone} entry={run} />
            <RunSaid alone={room.alone} run={run} />
          </div>
        ))}
    </>
  );
}
export function Stops({ alone, entry }: { alone: Alone; entry: Room['entry'] }): JSX.Element | null {
  if (entry?.state === 'waiting' && entry.holds?.length === 0 && entry.worth !== null && hasCents(entry.worth)) {
    return (
      <div className="ai-presses">
        <strong>{liesWords(entry.worth)} in its account</strong>
        <button type="button" className="press" disabled={alone.busy !== null} onClick={() => alone.returnWaiting(entry.id)}>
          {alone.busy === `back:${entry.id}` ? 'Waiting for your wallet' : 'Take it back'}
        </button>
      </div>
    );
  }
  return entry ? (
    <div className="ai-presses">
      {entry.state === 'waiting' ? <p>{entry.worth === null ? 'Balance unknown.' : liesWords(entry.worth) + ' in its account'}</p> : null}
      <StopIt alone={alone} run={entry} />
    </div>
  ) : null;
}

/** The two things no connection can do, in one place: they are read before it is connected and after. */
const Never = (): JSX.Element => (
  <>
    <li className="not">Start, change or enlarge a run without your yes</li>
    <li className="not">Pay, sign, or see anything else of your account</li>
  </>
);
/** What a connection may do and what it can't, for how long, and the one press that ends it. */
export function May({ inbox, job, room }: { inbox: AssistantInbox; job: AssistantJob; room: Room }): JSX.Element {
  const one = useOne(),
    [sure, ask] = useState(false),
    on = isOn(job, room.now),
    trades = mayTrade(room.run);
  return (
    <div className="ai-may">
      <ul>
        <li>Write down one idea, one run and one payment for you</li>
        <li>Read the figures you show it</li>
        <Never />
      </ul>
      <p className="rk-note">
        {on ? `Connected until ${whenOf(job.until)}` : job.state === 'locked' ? 'Locked' : 'Not connected any more'}
      </p>
      {on ? (
        <div className="ai-presses">
          <button
            type="button"
            className="press quiet"
            disabled={!!one.busy}
            onClick={() =>
              trades && !sure
                ? ask(true)
                : void one.run('end', async () => {
                    const r = await inbox.decide({ action: 'end', id: job.id });
                    if (!r.ok) throw new Error('No answer. It may still be connected, so look here again in a moment.');
                    ask(false);
                  })
            }
          >
            {one.busy ? 'Disconnecting' : sure ? 'Disconnect only' : 'Disconnect'}
          </button>
          {sure ? (
            <button type="button" className="press quiet" onClick={() => ask(false)}>
              Cancel
            </button>
          ) : null}
          {trades ? <span className="rk-note">Disconnecting doesn’t stop what trades. “Stop it” does.</span> : null}
        </div>
      ) : null}
      <Bad words={one.bad} />
    </div>
  );
}
/** Once disconnected, nothing of an idea is kept. One that was started stays all the same, because it says how that ended. */
export const othersOf = (room: Pick<Room, 'jobs' | 'job' | 'now' | 'runOf'>): readonly AssistantJob[] =>
  room.jobs.filter(
    (one) =>
      one.id !== room.job?.id &&
      (one.proposals.length ||
        one.stopped ||
        one.ownerSawStart ||
        isOn(one, room.now) ||
        mayTrade(room.runOf(one)) ||
        room.runOf(one) === 'never'),
  );
/** The jobs before this one, each a press. */
export function Others({ room, to }: { room: Room; to(at: string): void }): JSX.Element | null {
  const others = othersOf(room);
  if (!others.length) return null;
  return (
    <div className="ai-others">
      {others.slice(0, 12).map((job) => {
        const idea = ideaOf(job),
          entry = known(room.alone.runs)?.find((one) => one.id === job.id);
        return (
          <button key={job.id} type="button" className="py-hit" onClick={() => to(job.id)}>
            <Letter of={idea?.market ?? 'A'} dim={!isOn(job, room.now)} />
            <span>
              <b>{idea ? `${idea.market}, ${idea.fast} and ${idea.slow}` : (entry?.name ?? 'Without an idea')}</b>
              <small>{lineOf(job, room.runOf(job), room.now, entry?.worth ?? null, entry?.left)}</small>
            </span>
            <Sign of="go" />
          </button>
        );
      })}
    </div>
  );
}
const ASKS = [
  'Find one simple idea for SOL, test it with $500 and $50 a trade, and prepare a run for one week that stops after losing $25.',
  'Would buying BTC when its 10-hour average crosses above the 50-hour one have paid after costs? Test it with $1,000 and $100 a trade.',
  'Prepare $12 to @maya for lunch. I send it myself.',
] as const;
/** Connected, and nothing came yet: what to say to it. `on`: it is connected. Once it isn't, nobody listens, and nothing is said of telling it something. */
export const Tell = ({ paying, on, runs }: { paying: boolean; on: boolean; runs: boolean }): JSX.Element | null =>
  on ? (
    <div className="ai-tell">
      <h2>{paying ? 'It wrote a payment down. What else could it do?' : 'It’s connected. Now tell it what you want'}</h2>
      <ul>
        {ASKS.map((words) => (
          <li key={words}>
            <q>{words}</q>
            <Copy of={words}>Copy</Copy>
          </li>
        ))}
      </ul>
      <p className="rk-note" role="status">
        What it writes down appears here by itself. Nothing trades and nothing is paid before your yes.
      </p>
    </div>
  ) : runs ? null : (
    <p className="rk-note">This connection is over, and nothing it wrote down is kept.</p>
  );
/** What it is, for whoever hasn't used it. */
export function Why(): JSX.Element {
  return (
    <>
      <ol className="ai-why">
        <li>
          <b>It writes an idea down</b>
          <span>When to buy, when to sell, how much. Nothing trades by that.</span>
        </li>
        <li>
          <b>You see it on real prices</b>
          <span>Tested after every cost. The last days stay closed until you open them.</span>
        </li>
        <li>
          <b>Your yes lets it trade</b>
          <span>With an amount, limits and an end you agreed to. One press stops it.</span>
        </li>
      </ol>
      <div className="ai-may ai-never">
        <h3>What it can never do</h3>
        <ul>
          <Never />
        </ul>
      </div>
    </>
  );
}
/** `phone`: how it works stands in a part of its own there, under what can be pressed. */
export function Outside({ door, phone = false, children }: { door(): void; phone?: boolean; children?: ReactNode }): JSX.Element {
  return (
    <>
      <h2 className="ai-says">Review AI strategies before trading.</h2>
      {phone ? null : <Why />}
      {children}
      <button type="button" className="press" onClick={door}>
        Sign in to connect it
      </button>
    </>
  );
}
export const said = (room: Room): string | null =>
  room.is === 'loading'
    ? 'Reading your connections'
    : room.is === 'away'
      ? 'Your connections can’t be read right now. What trades goes on inside its limits, and stands in the Lab. We keep asking.'
      : room.is === 'shut'
        ? 'Connecting an assistant isn’t open here yet. The room fills by itself as soon as it is.'
        : null;
export const useSignedIn = (plug: Plug): boolean | null => {
  const who = useKnown(plug.who);
  return who ? who.as !== 'visitor' : null;
};
/** What of its proposals can still be answered. */
export function whatOf(
  room: Pick<Room, 'now' | 'canStart' | 'run' | 'entry'> & { readonly alone: Pick<Alone, 'runs'> },
  job: AssistantJob,
  first: string,
) {
  const [idea, limits, payment] = [ideaOf(job), limitsOf(job), paymentOf(job)],
    open = isOn(job, room.now),
    // It was agreed to, nothing of it is in the list, and nobody saw it trade: the same press finds it or makes it, and never makes two.
    again =
      room.run === 'unknown' && room.alone.runs.is === 'known' && !room.entry && !job.stopped && !job.ownerSawStart && !!job.reviewedTest;
  return {
    idea,
    limits,
    payment: open ? payment : undefined,
    again,
    refused: room.run === 'not_started' ? job.refused : undefined,
    /** It wrote a run down, and nothing can start here. It is shown all the same, without a press. */
    shut: open && (!room.canStart || room.alone.runs.is === 'unknown') && !!idea && !!limits && room.run === 'not_started',
    asks:
      open &&
      room.canStart &&
      !!first &&
      ((room.run === 'not_started' && room.alone.runs.is === 'known') || room.run === 'waiting' || again),
  };
}
