/** One job of their assistant: the rule in its parts, the days as a picture, what it made after costs, and what it asks for. */
import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { NOT_YET } from '../../../base/known.ts';
import { useLive, useNow } from '../../../base/use-live.ts';
import { abs, neg } from '../../../base/dec.ts';
import type { Known, Step } from '../../../plug.ts';
import type { AssistantInbox, AssistantJob } from '../../../plug/person.ts';
import type { LabDraft, LabLoser, LabPart, LabRow, LabTest } from '../../../plug/lab.ts';
import type { AssistantRunState, Connector, TestIdea } from '../../../plug/rooms/ai.ts';
import { useKnown, usePlug } from '../../columns/kit.tsx';
import { LabChart } from '../../lab/chart.tsx';
import { UNREAL, answerOf, costsOf, daysWords, dollars, isReal, pct, resultTone } from '../../lab/words.ts';
import { useOne } from '../family.tsx';
import { STEPS, backOf, behind, dayWords, daysOf, ruleOf, uncheckable } from './state.ts';

export interface JobProps {
  readonly engine: Connector;
  readonly inbox: AssistantInbox;
  readonly job: AssistantJob;
  readonly lab: LabPart;
  readonly run: AssistantRunState;
  readonly phone: boolean;
}
const DAY = 86_400_000;

/** The tests of this job. What the service knows goes before what this page remembers: another device may have made them. */
export function useTests(job: AssistantJob): {
  first: string;
  last: string;
  tried(id: string): void;
  opened(id: string): void;
} {
  const [here, set] = useState({ of: job.id, first: '', last: '' }),
    mine = here.of === job.id ? here : { of: job.id, first: '', last: '' },
    first = job.checked?.[0]?.testId ?? job.results?.[0]?.testId ?? job.reviewedTest ?? mine.first;
  return {
    first,
    last: job.checked?.[1]?.testId ?? job.results?.[1]?.testId ?? mine.last,
    tried: (id) => set({ ...mine, first: id }),
    opened: (id) => set({ ...mine, last: id }),
  };
}
export type Tests = ReturnType<typeof useTests>;

/** `unkept`: it has no closed days to open, so that step isn't one of its own. */
export function Path({ at, unkept }: { at: number; unkept: boolean }): JSX.Element {
  return (
    <ol className="ai-path" aria-label="Where this job stands">
      {STEPS.filter((name) => !unkept || name !== 'Closed days').map((name, i) => (
        <li key={name} className={i < at ? 'done' : i === at ? 'now' : ''} aria-current={i === at ? 'step' : undefined}>
          {name}
        </li>
      ))}
    </ol>
  );
}
export function Rule({ idea }: { idea: TestIdea }): JSX.Element {
  return (
    <dl className="ai-rule">
      {ruleOf(idea).map(([what, when]) => (
        <div key={what}>
          <dt>{what}</dt>
          <dd>{when}</dd>
        </div>
      ))}
      <div>
        <dt>Uses {dollars(idea.order)}</dt>
        <dd>a trade, of {dollars(idea.money)}</dd>
      </div>
    </dl>
  );
}
/** What the coin cost on the days that are open. The closed ones show nothing, so that nobody looks at them by accident. */
function Price({ coin, step, from, until }: { coin: string; step: Step; from: number; until: number }): JSX.Element | null {
  // An idea names the coin, and prices go by the market that a run trades.
  const live = usePlug().candles(`${coin}-PERP`, step),
    all = useKnown(live),
    asked = useRef({ of: '', times: 0 }),
    [turn, again] = useState(0),
    start = all?.[0]?.t ?? null;
  // The first answer may not reach back that far. An older page that comes before the first fresh one is dropped, so it is looked at again after each.
  useEffect(() => {
    if (asked.current.of !== coin) asked.current = { of: coin, times: 0 };
    if (start === null || start <= from + DAY || asked.current.times >= 4) return;
    asked.current.times += 1;
    let on = true;
    const look = (): void => {
      if (on) again((n) => n + 1);
    };
    live.older().then(look, look);
    return () => {
      on = false;
    };
  }, [live, coin, start, from, turn]);
  const line = useMemo(() => {
    const some = (all ?? []).filter((one) => one.t >= from && one.t < until);
    // A part of the days would look like all of them.
    if (some.length < 8 || some[0]!.t > from + (until - from) * 0.05) return null;
    const closes = some.map((one) => one.c),
      [low, high] = [Math.min(...closes), Math.max(...closes)];
    return some
      .map(
        (one, i) =>
          `${i ? 'L' : 'M'}${(((one.t - from) / (until - from)) * 1000).toFixed(1)} ${(96 - ((one.c - low) / (high - low || 1)) * 90).toFixed(2)}`,
      )
      .join('');
  }, [all, from, until]);
  return line ? (
    <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden>
      <path className="under" d={`${line}L1000 100L0 100Z`} />
      <path d={line} />
    </svg>
  ) : null;
}
/** The days before anything was tested: how many are looked at, and how many stay closed. `last`: null while nobody can say which of the two it is. */
export function Days({
  idea,
  until,
  last = 'closed',
}: {
  idea: TestIdea;
  until: number | null;
  last?: 'closed' | 'seen' | null;
}): JSX.Element {
  const { open, closed } = daysOf(idea),
    from = until === null ? null : until - idea.days * DAY;
  return (
    <div className="ai-days">
      <div style={{ flex: open }}>
        {from === null ? null : (
          <Price key={from} coin={idea.market} step={idea.interval === '1m' ? '5m' : '4h'} from={from} until={from + open * DAY} />
        )}
        <b>The first {dayWords(open)}</b>
        <span>
          {from === null ? 'It is tested on these' : `${idea.market} from ${daysWords(from, from + open * DAY)}. It is tested on these`}
        </span>
      </div>
      <div className="closed" style={{ flex: closed }}>
        <b>The last {dayWords(closed)}</b>
        {last ? (
          <span>
            {last === 'closed' ? 'Closed until you open them, once' : `No check here: you have seen ${closed === 1 ? 'it' : 'them'} before`}
          </span>
        ) : null}
      </div>
    </div>
  );
}

const rowsOf = (rows: Known<readonly LabRow[]>, kind: LabRow['kind']): readonly string[] =>
  'value' in rows ? rows.value.filter((one) => one.kind === kind && one.state !== 'failed').map((one) => one.id) : [];
/**
 * Which of these tests, the newest first, tested exactly this. The Lab puts ideas with other stops and amounts under one name, so only the whole
 * sentence and the rules as the Lab read them back count. `id` is empty as long as it isn't sure.
 */
function useSame(
  lab: LabPart,
  ids: readonly string[],
  as: { readonly words: string | null; readonly says: readonly string[] } | null,
): { readonly id: string; readonly is: 'reading' | 'unread' | 'over' } {
  const [others, pass] = useState<ReadonlySet<string>>(new Set()),
    now = as ? ids.find((id) => !others.has(id)) : undefined,
    seen = useLive(now === undefined ? NOT_YET : lab.test(now)),
    test = now !== undefined && 'value' in seen && seen.value.id === now ? seen.value : null,
    same = !!test && !!as?.words && test.words === as.words && test.says.join('\n') === as.says.join('\n');
  useEffect(() => {
    if (test && !same) pass((was) => new Set(was).add(test.id));
  }, [test, same]);
  return { id: same ? test.id : '', is: now === undefined ? 'over' : !test && seen.is === 'unknown' ? 'unread' : 'reading' };
}

export function Idea({ engine, inbox, job, lab, run, phone, idea, tests }: JobProps & { idea: TestIdea; tests: Tests }): JSX.Element {
  const first = useLive(lab.test(tests.first)),
    last = useLive(lab.test(tests.last)),
    t = tests.first && first.is === 'known' ? first.value : null,
    end = tests.last && last.is === 'known' ? last.value : null,
    done = t?.state.is === 'done' ? t.state.result : null,
    // The closed days open once. Were they opened before this page was loaded, their answer is there already.
    rows = useLive(done && t && !tests.last ? lab.tests(t.idea) : NOT_YET),
    opened = useSame(lab, rowsOf(rows, 'final'), t).id,
    // While it runs only its idea says whether days were kept back for it.
    ideas = useLive(t?.state.is === 'running' ? lab.ideas : NOT_YET),
    kept = t && 'value' in ideas ? ideas.value.find((x) => x.id === t.idea)?.kept.state : undefined;
  useEffect(() => {
    if (opened) tests.opened(opened);
  });
  // It never traded, so its test is all there is of it.
  if (run === 'never' && done && t)
    return (
      <>
        <Rule idea={idea} />
        <Tested key={t.id} engine={engine} inbox={inbox} job={job} lab={lab} phone={phone} idea={idea} tests={tests} t={t} end={end} />
      </>
    );
  // While it trades, what it does now leads, and its test is a look back.
  if (run !== 'not_started' && done && t)
    return (
      <>
        <Rule idea={idea} />
        <details className="ai-back">
          <summary>{backOf(idea, done, end?.state.is === 'done' ? end.state.result : null)}</summary>
          <Tested key={t.id} engine={engine} inbox={inbox} job={job} lab={lab} phone={phone} idea={idea} tests={tests} t={t} end={end} />
        </details>
      </>
    );
  return (
    <>
      <Path
        at={behind({ first: !!done, last: end?.state.is === 'done' }, run)}
        unkept={!tests.last && (!!uncheckable(done) || kept === 'none')}
      />
      <Rule idea={idea} />
      {!tests.first ? (
        <Untested engine={engine} inbox={inbox} job={job} lab={lab} idea={idea} tests={tests} />
      ) : !t ? (
        <p className="rk-note" role="status">
          {first.is === 'loading'
            ? 'Reading its test'
            : 'Its test can’t be read right now. Nothing is lost: it lies with your ideas in the Lab.'}
        </p>
      ) : t.state.is === 'running' ? (
        <>
          <Days idea={idea} until={t.from + idea.days * DAY} last={kept === undefined ? null : kept === 'closed' ? 'closed' : 'seen'} />
          <p className="rk-note" role="status">
            The Lab is testing it on the first {dayWords(daysOf(idea).open)}. This page shows the answer by itself.
          </p>
        </>
      ) : t.state.is === 'failed' ? (
        <p className="rk-warn" role="alert">
          {t.state.words}
        </p>
      ) : (
        <Tested key={t.id} engine={engine} inbox={inbox} job={job} lab={lab} phone={phone} idea={idea} tests={tests} t={t} end={end} />
      )}
    </>
  );
}

/** The Lab's lists are read once a minute, and at once by the page whose own test began. */
const LISTS_MS = 65_000;
const AT_ONCE_MS = 5_000;
/**
 * A test that was begun before this page was loaded, found again in the Lab by what it tests. Nobody starts it a second time by accident, because each
 * start counts as one more try. `is`: `looking` until the Lab has said it, `lost` when it can't be read, `there` while the page that started it still
 * waits for the Lab: only that one knows how far it is, and every other device just that it waits.
 */
function useBegun(engine: Connector, job: AssistantJob, lab: LabPart, idea: TestIdea, draft: LabDraft | null) {
  const asked = !!job.testProgress,
    goes = useLive(lab.goes),
    ideas = useLive(asked ? lab.ideas : NOT_YET),
    of =
      draft && 'value' in ideas
        ? ideas.value.find((one) => {
            // Without closed days it ends where they would begin.
            const end = Math.max(one.until, one.kept.until) + (one.kept.state === 'none' ? daysOf(idea).closed * DAY : 0);
            return (
              one.name === draft.name &&
              one.coin === draft.coin &&
              one.step === draft.step &&
              Math.round((end - one.from) / DAY) === idea.days &&
              Math.abs(end - draft.until) < 2 * DAY
            );
          })
        : undefined,
    rows = useLive(of ? lab.tests(of.id) : NOT_YET),
    // While a start of theirs still goes, what lies there is from before it.
    on = 'value' in goes && goes.value,
    asks = useMemo(() => (draft && !on ? { words: engine.sentence(idea), says: draft.says } : null), [draft, on, engine, idea]),
    first = useSame(lab, of ? rowsOf(rows, 'try') : [], asks),
    read = of ? rows : ideas,
    stage = job.testProgress,
    now = useNow(5_000),
    [last, hear] = useState(() => ({ id: job.id, stage, on, /** This page waited for it itself. */ went: on, at: Date.now() })),
    // What the lists said before the last news of this test says nothing about it.
    isRead = read.is === 'known' && now - last.at >= (last.went ? AT_ONCE_MS : LISTS_MS);
  if (last.id !== job.id || last.stage !== stage || last.on !== on)
    hear({ id: job.id, stage, on, went: on || (last.went && last.id === job.id && last.stage === stage), at: Date.now() });
  return {
    first: first.id,
    is: !asked
      ? null
      : on
        ? 'goes'
        : first.id || !draft || read.is === 'loading' || goes.is === 'loading' || first.is === 'reading'
          ? 'looking'
          : read.is === 'unknown' || first.is === 'unread'
            ? 'lost'
            : stage === 'waiting_for_lab' && !last.went
              ? 'there'
              : stage !== 'needs_owner' && !isRead
                ? 'looking'
                : 'gone',
  } as const;
}
function Untested({
  engine,
  inbox,
  job,
  lab,
  idea,
  tests,
}: Pick<JobProps, 'engine' | 'inbox' | 'job' | 'lab'> & { idea: TestIdea; tests: Tests }): JSX.Element {
  const [draft, set] = useState<LabDraft | null>(null),
    [loses, warn] = useState<readonly LabLoser[]>([]),
    /** They looked at some of the last days before, so only a test without a final check is left. */
    [seen, see] = useState(false),
    [sure, ask] = useState(false),
    one = useOne(),
    asked = useRef(''),
    span = idea.days * DAY,
    { open, closed } = daysOf(idea),
    begun = useBegun(engine, job, lab, idea, draft),
    waits = useKnown(lab.waits),
    /** It was started before, and either goes on or nobody knows yet. */ held = begun.is !== null && begun.is !== 'gone' && !one.busy,
    /** That page may be closed for good, so there is a way on from here, by a second press. */
    there = begun.is === 'there' && !one.busy && !loses.length && !seen;
  useEffect(() => {
    if (!begun.first || one.busy === 'begin') return;
    tests.tried(begun.first);
    // Their assistant asks for it, and would wait for the Lab for ever.
    if (job.testProgress === 'waiting_for_lab') void inbox.decide({ action: 'progress', id: job.id, stage: 'awaiting_share' });
  });
  // Reading it back tests nothing and uses nothing up, so nobody has to press for it.
  const read = useCallback(
    () =>
      one.run(
        'read',
        async () => {
          const r = await engine.read(lab, idea);
          if (!r.ok) throw new Error(r.words);
          set(r.draft);
        },
        'The Lab doesn’t answer. Nothing was tested.',
      ),
    [engine, lab, idea, one],
  );
  useEffect(() => {
    const key = `${job.id} ${engine.sentence(idea)}`;
    if (asked.current === key) return;
    asked.current = key;
    void read();
  });
  const begin = (d: LabDraft): void =>
    void one.run(
      'begin',
      async () => {
        const goes = await inbox.decide({ action: 'progress', id: job.id, stage: 'waiting_for_lab' });
        if (!goes.ok) throw new Error('This connection has changed or ended. Nothing was tested.');
        const r = await lab.confirm(d.id, {
          // The same first days as with a final check, so that this result means the same everywhere it is read.
          days: { from: d.until - span, until: seen ? d.until - closed * DAY : d.until },
          ...(seen ? { nothingKept: true as const } : {}),
          ...(loses.length ? { givesUp: loses.map((x) => x.id) } : {}),
        });
        void inbox.decide({ action: 'progress', id: job.id, stage: r.ok ? 'awaiting_share' : 'needs_owner' });
        if (r.ok) return tests.tried(r.value.test);
        warn(r.loses ?? []);
        if (r.seen && !seen) return see(true);
        if (!r.loses?.length) throw new Error(r.words);
      },
      'No answer from the Lab. Look at your ideas there before you try again: it may have begun.',
    );
  return (
    <>
      <Days idea={idea} until={draft?.until ?? null} last={seen ? 'seen' : 'closed'} />
      {draft ? (
        <details className="ai-more">
          <summary>How the Lab understood it</summary>
          {draft.says.map((words, i) => (
            <p key={i}>{words}</p>
          ))}
          {draft.rates ? (
            <p>
              Costs in hundredths of a percent: exchange {draft.rates.fee}, INTAFACED {draft.rates.app ?? 'not known'}, spread{' '}
              {draft.rates.spread ?? 'not known'}, a worse price {draft.rates.slips}. Each order arrives {draft.rates.lateMs} ms late.
            </p>
          ) : null}
        </details>
      ) : null}
      {draft?.notes.map((note, i) => (
        <p key={i} className="rk-note">
          {note.why}
        </p>
      ))}
      {seen ? (
        <p className="rk-warn" role="alert">
          You have seen {closed === 1 ? 'the last day' : `some of the last ${closed} days`} of {idea.market} before, so{' '}
          {closed === 1 ? 'it' : 'they'} can’t check this idea any more. You can still test it on the first {dayWords(open)}, without that
          check. An idea for a coin you haven’t tested can have one: connect your assistant once more and ask it.
        </p>
      ) : null}
      {loses.length ? (
        <p className="rk-warn" role="alert">
          {loses.map((x) => x.name).join(', ')} {loses.length === 1 ? 'keeps its' : 'keep their'} own closed days among these. If you test
          them now, {loses.length === 1 ? 'it loses its' : 'they lose their'} final check for good.
        </p>
      ) : null}
      {waits && (one.busy === 'begin' || begun.is === 'goes') ? (
        <p className="rk-note" role="status">
          {waits.for === 'past'
            ? `The Lab is fetching the past prices of ${idea.market}. That happens once and can take minutes. You can look around meanwhile: the test goes on by itself.`
            : 'The Lab stopped answering. Your test is asked for again until it does, and counts as one try.'}
        </p>
      ) : begun.is && !one.busy && !one.bad && !loses.length && !(seen && begun.is === 'gone') ? (
        <p className="rk-note" role="status">
          {begun.is === 'goes'
            ? 'The Lab is starting this test. Its answer comes here by itself.'
            : begun.is === 'looking'
              ? 'You started this test before. Looking for it in the Lab.'
              : begun.is === 'lost'
                ? 'You started this test before, and the Lab can’t be read right now. Nothing is lost.'
                : begun.is === 'there'
                  ? `This test still waits for the Lab where you started it. Keep the app open there: the first past prices of ${idea.market} can take minutes. The answer comes here by itself.`
                  : 'You started this test before, and the Lab has no answer from it. You can start it again.'}
        </p>
      ) : null}
      {there && draft && sure ? <p className="rk-note">If it still goes on there, starting it here can count as one more try.</p> : null}
      <div className="ai-presses">
        {there && draft ? (
          <>
            <button type="button" className="press quiet" onClick={() => (ask(!sure), sure && begin(draft))}>
              {sure ? 'Start it here now' : 'Start it here instead'}
            </button>
            {sure ? (
              <button type="button" className="press quiet" onClick={() => ask(false)}>
                Cancel
              </button>
            ) : null}
          </>
        ) : draft ? (
          <button type="button" className="press" disabled={!!one.busy || (held && !loses.length && !seen)} onClick={() => begin(draft)}>
            {one.busy === 'begin'
              ? 'Starting the test'
              : loses.length
                ? 'Give that up and test'
                : seen
                  ? 'Test without a final check'
                  : `Test the first ${dayWords(open)}`}
          </button>
        ) : (
          <button type="button" className="press quiet" disabled={!!one.busy} onClick={() => void read()}>
            {one.busy ? 'The Lab is reading it' : 'Read it again'}
          </button>
        )}
        {loses.length ? (
          <button type="button" className="press quiet" disabled={!!one.busy} onClick={() => warn([])}>
            Cancel
          </button>
        ) : null}
        <span className="rk-note">A test uses no money.</span>
      </div>
      <Bad words={one.bad} />
    </>
  );
}
export const Bad = ({ words }: { words: string | null }): JSX.Element | null =>
  words ? (
    <p className="rk-warn" role="alert">
      {words}
    </p>
  ) : null;

/** What a test made, as the Lab says it, and its line over the days. */
function Tested({
  engine,
  inbox,
  job,
  lab,
  phone,
  idea,
  tests,
  t,
  end,
}: Omit<JobProps, 'run'> & { idea: TestIdea; tests: Tests; t: LabTest; end: LabTest | null }): JSX.Element | null {
  const [sure, ask] = useState(false),
    one = useOne(),
    { closed } = daysOf(idea),
    // Once the closed days are open, they are the answer that counts.
    shown = end?.state.is === 'done' ? end : t,
    r = shown.state.is === 'done' ? shown.state.result : null,
    knows = (id: string): boolean => !!job.results?.some((x) => x.testId === id);
  if (!r) return null;
  const [begins, made, of] = answerOf(r),
    // Nothing is left to open: the Lab says why, and a press would only end in its no.
    never = tests.last ? null : uncheckable(r),
    trust = isReal(r) ? (r.trust?.says ?? shown.notAPromise) : UNREAL,
    next = !knows(t.id) ? t : end?.state.is === 'done' && !knows(end.id) ? end : null;
  return (
    <>
      <div className="ai-answer" aria-live="polite">
        <h2>
          {begins} <b className={resultTone(r)}>{made}</b> {of}
        </h2>
        <p className="rk-note">
          {shown.kind === 'final'
            ? `On the last ${dayWords(closed)}, which nobody had looked at`
            : `On the first ${dayWords(daysOf(idea).open)}`}
          {shown.madeUp ? '. The prices are made up' : ''}
        </p>
      </div>
      <div className="ai-line">
        <LabChart
          result={r}
          coin={shown.coin}
          from={shown.from}
          until={shown.until}
          phone={phone}
          kept={
            tests.last || never
              ? null
              : { until: t.from + idea.days * DAY, children: phone ? null : `${closed === 1 ? 'The last day' : `${closed} days`}, closed` }
          }
        />
      </div>
      <dl className="ai-figures">
        <div>
          <dt>Trades</dt>
          <dd>
            {r.trades} <small>{r.trades ? `${r.won} won` : ''}</small>
          </dd>
        </div>
        <div>
          <dt>Fell at most</dt>
          <dd>{pct(neg(abs(r.fallPercent)), 1, false)}</dd>
        </div>
        <div>
          <dt>Costs took</dt>
          <dd>{r.trades ? dollars(costsOf(r)) : dollars('0')}</dd>
        </div>
        <div>
          <dt>Just holding {shown.coin}</dt>
          <dd>{dollars(r.held, true)}</dd>
        </div>
      </dl>
      <p className="ai-trust">{trust}</p>
      {never && !trust.includes(never) ? <p className="rk-note">{never}</p> : null}
      {end?.state.is === 'running' ? (
        <p className="rk-note" role="status">
          The Lab is testing it on the last {dayWords(closed)}.
        </p>
      ) : end?.state.is === 'failed' ? (
        <Bad words={end.state.words} />
      ) : null}
      {sure && !tests.last && !never ? (
        <p className="rk-note">You can open them once. After that no test of this idea has days left that nobody has looked at.</p>
      ) : null}
      <div className="ai-presses">
        {next ? (
          <button
            type="button"
            className="press quiet"
            disabled={!!one.busy}
            onClick={() =>
              void one.run('share', async () => {
                if (!(await engine.share(inbox, job.id, next.id))) throw new Error('That didn’t go. Your assistant sees no figures yet.');
              })
            }
          >
            {one.busy === 'share' ? 'One moment' : next.kind === 'final' ? 'Show it these figures too' : 'Show it these figures'}
          </button>
        ) : (
          <span className="rk-note">Your assistant can read these figures.</span>
        )}
        {tests.last || never ? null : sure ? (
          <>
            <button
              type="button"
              className="press"
              disabled={!!one.busy}
              onClick={() =>
                void one.run(
                  'final',
                  async () => {
                    const a = await lab.final(t.id);
                    if (!a.ok) throw new Error(a.words);
                    tests.opened(a.value.test);
                  },
                  'No answer from the Lab. Look at your ideas there before you try again: they may be open already.',
                )
              }
            >
              {one.busy === 'final' ? 'Opening' : 'Open them now'}
            </button>
            <button type="button" className="press quiet" disabled={!!one.busy} onClick={() => ask(false)}>
              Cancel
            </button>
          </>
        ) : (
          <button type="button" className="press quiet" disabled={!!one.busy} onClick={() => ask(true)}>
            Open the last {dayWords(closed)}
          </button>
        )}
      </div>
      <Bad words={one.bad} />
    </>
  );
}
