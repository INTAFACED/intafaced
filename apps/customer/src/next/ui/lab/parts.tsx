/** The pieces of the room that the desktop and the phone share: what was understood, the answer, what it cost, whether it was luck, and what comes next. */
import { Fragment, useEffect, useId, useRef, useState, type JSX, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { abs, cmp, isDec, isZero, plain, toPixel } from '../../base/dec.ts';
import type { Dec, Known, Time } from '../../plug.ts';
import type { LabDraft, LabIdea, LabNo, LabNumber, LabResult, LabRow, LabSettings, LabStep, LabTest, LabWait } from '../../plug/lab.ts';
import { asNamed } from '../../base/as-named.ts';
import { useLive, useNow } from '../../base/use-live.ts';
import { Face } from '../columns/kit.tsx';
import { known } from '../columns/trail.ts';
import type { Lab } from './state.ts';
import {
  answerOf,
  askedOf,
  brokeWords,
  CHECK,
  costRows,
  costsOf,
  countOf,
  day,
  dayAmong,
  daysWords,
  dollars,
  ENDED,
  exact,
  EXAMPLES,
  falls,
  heldFor,
  ideasSaid,
  isReal,
  luckWords,
  missedWords,
  UNREAL,
  checkName,
  withUnit,
  apartWords,
  KEPT,
  lastDay,
  lineTone,
  NEAR,
  openWords,
  pct,
  rateRows,
  minus,
  offerIn,
  onCoin,
  resultTone,
  STEP,
  toldWords,
  toneIn,
  toneOf,
  triesWords,
  twinsOf,
  VERDICT,
  waitWords,
} from './words.ts';

/** Why a list or a test isn't here, or null when it is. */
export const whyOf = (of: Known<unknown>, loads: string): string | null =>
  of.is === 'loading' ? loads : of.is === 'unknown' ? of.why : null;

// ---------------------------------------------------------------- where the focus goes

/** The button that was pressed is gone or can't be pressed any more, and the focus with it. So it goes to what came of the press. */
export const land = (to: HTMLElement | null): void => {
  if (to && (document.activeElement ?? document.body) === document.body) to.focus({ preventScroll: true });
};
/**
 * Something else was opened, so the focus goes to its heading, also from a line that still stands in the list beside it. The form for an idea that
 * trades by itself takes it itself, and so does the field on a laptop.
 */
export function useOpened(room: RefObject<HTMLElement | null>, page: string, isForm: boolean): void {
  const was = useRef(page);
  useEffect(() => {
    if (was.current === page) return;
    was.current = page;
    const on = document.activeElement ?? document.body;
    // Whoever is in the search by now stays there.
    if (isForm || (on !== document.body && !room.current?.contains(on))) return;
    room.current?.querySelector<HTMLElement>('.lab-answer h2, .lab-way h2')?.focus({ preventScroll: true });
  }, [room, page, isForm]);
}

// ---------------------------------------------------------------- the field

export function Say({ lab, placeholder }: { lab: Lab; placeholder: string }): JSX.Element {
  const field = useRef<HTMLTextAreaElement>(null),
    /** Code has lines of its own, so there Enter makes one. */ keys = (e: KeyboardEvent): void => {
      if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || (lab.pine && !e.metaKey && !e.ctrlKey)) return;
      e.preventDefault();
      lab.read();
    };
  return (
    <label className={`lab-say${lab.pine ? ' code' : ''}`}>
      <span className="unseen">Your idea, in your own words or as Pine code</span>
      <textarea
        ref={field}
        value={lab.text}
        rows={1}
        spellCheck={false}
        placeholder={placeholder}
        onChange={(e) => lab.say(e.target.value)}
        onKeyDown={keys}
        autoFocus={!matchMedia('(pointer: coarse)').matches}
      />
    </label>
  );
}
export function Examples({ lab, most = EXAMPLES.length }: { lab: Lab; most?: number }): JSX.Element {
  return (
    <>
      {EXAMPLES.slice(0, most).map((one) => {
        const says = one.says(lab.coin);
        return (
          <button key={one.name} type="button" className="item lab-example" onClick={() => lab.say(says)}>
            <b>{one.name}</b>
            <span>{says}</span>
          </button>
        );
      })}
    </>
  );
}
const STEPS: readonly LabStep[] = ['5m', '15m', '1h', '4h', '1d'];
/** What pasted code can't say itself. Nothing is chosen ahead: a stop somebody never saw would be ours, not theirs. */
export function Missing({ lab }: { lab: Lab }): JSX.Element {
  const s = lab.settings,
    number = (key: 'part' | 'stop' | 'target', name: string): JSX.Element => (
      <Amount key={key} name={name} value={s[key] ?? ''} unit="%" set={(v) => lab.set({ [key]: v || undefined } as Partial<LabSettings>)} />
    );
  return (
    <div className="lab-missing">
      <p>Code doesn’t say these. What stands in it already can stay empty here.</p>
      <div className="lab-fields">
        <Market lab={lab} />
        <span className="picks" role="group" aria-label="Length of one candle">
          {STEPS.map((step) => (
            <button key={step} type="button" aria-pressed={s.step === step} onClick={() => lab.set({ step })}>
              {STEP[step]}
            </button>
          ))}
        </span>
        {number('part', 'Per trade')}
        {number('stop', 'Stop')}
        {number('target', 'Take profit')}
      </div>
    </div>
  );
}
/** The coin they looked at stands here already, and any other can take its place. */
function Market({ lab }: { lab: Lab }): JSX.Element {
  const id = useId();
  return (
    <span className="lab-amount">
      <label htmlFor={id}>Market</label>
      <select id={id} value={lab.coin} onChange={(e) => lab.set({ coin: e.target.value })}>
        {(lab.coins.includes(lab.coin) ? lab.coins : [lab.coin, ...lab.coins]).map((one) => (
          <option key={one}>{one}</option>
        ))}
      </select>
    </span>
  );
}
export function Amount({
  name,
  value,
  unit,
  set,
  enter,
  wrong = false,
  about,
}: {
  /** The id of the words that say more about this number. */
  about?: string;
  name: string;
  value: string;
  unit: LabNumber['unit'];
  set(v: string): void;
  enter?: () => void;
  wrong?: boolean;
}): JSX.Element {
  const id = useId();
  return (
    <span className={`lab-amount ${wrong ? ' wrong' : ''}`}>
      <label htmlFor={id}>{name}</label>
      {unit === '$' ? <u>$</u> : null}
      <input
        id={id}
        inputMode="decimal"
        autoComplete="off"
        value={value}
        aria-invalid={wrong}
        aria-describedby={about}
        style={{ width: `${Math.max(2, value.length) + 0.6}ch` }}
        // In dollars and candles a comma parts the thousands, in a percent it is somebody's decimal point.
        onChange={(e) => set(e.target.value.replace(/,/g, unit === '%' ? '.' : '').replace(/[^\d.-]/g, ''))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') enter?.();
        }}
        onFocus={(e) => e.target.select()}
      />
      {unit === '$' ? null : <i className={unit === '%' ? '' : 'far'}>{unit}</i>}
    </span>
  );
}

// ---------------------------------------------------------------- what was understood

/** What wasn't clear is asked, one by one, and the answer goes into their own sentence. */
export function Asks({ no, lab }: { no: LabNo; lab: Lab }): JSX.Element {
  if (no.understood && !lab.pine) return <OnlyStop lab={lab} understood={no.understood} />;
  return (
    <div className="lab-asks" role="alert">
      <h3 ref={land} tabIndex={-1}>
        {no.words}
      </h3>
      {no.asks?.map((one, i) => (
        <Ask
          key={`${one.about ?? ''}${one.why}`}
          first={i === 0}
          lab={lab}
          about={one.about}
          why={one.why}
          line={lab.pine ? one.line : null}
        />
      ))}
      {no.offers?.length ? (
        <section className="lab-near">
          <h3>
            {no.offers.every((one) => one.kind === 'to_start')
              ? 'Or begin with one of these'
              : 'Or take one of these. None is exactly what you wrote.'}
          </h3>
          {no.offers.map((one) => {
            const [sign, name, why] = NEAR[one.kind];
            return (
              <button key={one.words} type="button" className={one.kind} disabled={lab.busy !== null} onClick={() => lab.take(one.words)}>
                <strong>
                  <i aria-hidden>{sign}</i>
                  {name}
                </strong>
                <span>
                  <Lit of={one.words} />
                </span>
                <em>{why}</em>
                <span>
                  <Lit of={one.changed.join(' ')} />
                </span>
              </button>
            );
          })}
        </section>
      ) : null}
      {no.seen && lab.draft ? (
        <p>
          <button type="button" className="press quiet" disabled={lab.busy !== null} onClick={lab.unkept}>
            Test these days without a final check
          </button>
        </p>
      ) : null}
      <Loses lab={lab} no={no} />
    </div>
  );
}
const STOPS: readonly Dec[] = ['3', '5', '10'];
/** Everything they said is clear and only the stop isn't there. So nothing of theirs is put in question: they read it back, and one press adds the stop. */
function OnlyStop({ lab, understood }: { lab: Lab; understood: readonly string[] }): JSX.Element {
  const [own, set] = useState(''),
    isStop = isDec(own) && cmp(own, '0') > 0 && cmp(own, '100') < 0,
    go = (): void => {
      if (isStop) lab.stopAt(plain(own));
    };
  return (
    <div className="lab-asks lab-back" role="alert">
      <section>
        <h3 ref={land} tabIndex={-1}>
          Your idea is clear. Only its stop is missing.
        </h3>
        <ol>
          {understood.map((one) => (
            <li key={one}>
              <Lit of={one} />
            </li>
          ))}
        </ol>
      </section>
      <section>
        <h3>How far may the price go against you before the trade is closed?</h3>
        <p>That is your stop. Without one a single trade could lose almost everything, so nothing is tested without it.</p>
        <div className="lab-fields">
          <span className="picks" role="group" aria-label="Your stop">
            {STOPS.map((one) => (
              <button key={one} type="button" disabled={lab.busy !== null} onClick={() => lab.stopAt(one)}>
                {one}%
              </button>
            ))}
          </span>
          <Amount name="Another" value={own} unit="%" set={set} enter={go} wrong={own !== '' && !isStop} />
          <button type="button" className="press quiet" disabled={!isStop || lab.busy !== null} onClick={go}>
            Take this
          </button>
        </div>
      </section>
    </div>
  );
}
/** The words of an idea, with the coin it was tested on where they don't name that one. */
export const Named = ({ words, coin }: { words: string; coin: string }): JSX.Element => {
  const on = onCoin(words, coin);
  return (
    <>
      <q>{words}</q>
      {on ? <b>{on}</b> : null}
    </>
  );
};
/**
 * What a test would take from other ideas of theirs, said by name before the press that takes it, with the way on which nobody loses anything.
 * `from`: the coin of the answer they press it on. The days of another one may be asked for there.
 */
export function Loses({ lab, no, from }: { lab: Lab; no: LabNo; from?: string | undefined }): JSX.Element | null {
  const { loses, costsNothing } = no;
  if (!loses?.length) return null;
  const isOne = loses.length === 1,
    [first] = loses,
    coin = first?.idea?.coin,
    where = from && coin && coin !== from ? `on ${coin}` : 'on all days',
    // The one idea stands right above, with its own words.
    names = isOne ? 'that idea' : ideasSaid(loses.map((one) => one.name));
  return (
    <div className="lab-keeper">
      {loses.map(({ id, name, idea }) =>
        idea ? (
          <IdeaLine key={id} lab={lab} one={idea} on={false} />
        ) : (
          <p key={id}>
            <q>{name}</q>
          </p>
        ),
      )}
      <p>
        You haven’t seen how {isOne ? 'it' : 'they'} did
        {isOne && first?.idea ? ` from ${daysWords(first.idea.kept.from, first.idea.kept.until)}` : ' on these days'}. So these days can
        still show whether {isOne ? 'it works' : 'they work'} on something new. That is the final check, and it works once.
      </p>
      <p>
        <b>
          If you test this one {where}, {names} {isOne ? 'loses its' : 'lose their'} final check for good.
        </b>{' '}
        Your list, {isOne ? 'its' : 'their'} result and the page where you let {isOne ? 'it' : 'them'} trade will say so. If{' '}
        {isOne ? 'it trades' : 'one of them trades'} by itself, that goes on.
      </p>
      <p className="picks">
        <button type="button" className="press quiet" disabled={lab.busy !== null} onClick={lab.anyway}>
          Test it anyway
        </button>
        {costsNothing ? (
          <button type="button" className="press quiet" disabled={lab.busy !== null} onClick={lab.shorter}>
            Test only {daysWords(costsNothing.from, costsNothing.until)}
          </button>
        ) : null}
      </p>
      {costsNothing ? <p className="dim">On fewer days no idea loses its final check, but the answer has less to go by.</p> : null}
    </div>
  );
}
/** Why a press did nothing, on the page of an answer. */
export const Refused = ({ lab, coin }: { lab: Lab; coin: string | undefined }): JSX.Element | null =>
  lab.no ? (
    <div className="lab-no" role="alert">
      <p className="warn" ref={land} tabIndex={-1}>
        {lab.no.words}
      </p>
      <Loses lab={lab} no={lab.no} from={coin} />
    </div>
  ) : null;
/** An idea of the lab's stands in the field, so theirs stands under it: to compare the two, and to go back in one press. */
export const Wrote = ({ lab }: { lab: Lab }): JSX.Element | null =>
  lab.wrote === null ? null : (
    <p className="lab-wrote">
      <span>
        You wrote <q>{lab.wrote}</q>
      </span>
      <button type="button" className="press quiet" onClick={lab.own}>
        Back to my words
      </button>
    </p>
  );
function Ask({
  lab,
  about,
  why,
  line,
  first,
}: {
  lab: Lab;
  about: string | null;
  why: string;
  line: number | null;
  first: boolean;
}): JSX.Element {
  const [words, set] = useState(''),
    id = useId(),
    field = useRef<HTMLInputElement>(null),
    offer = lab.pine ? null : offerIn(why);
  // Whoever types answers with the same hands. Under a thumb it would only bring the keyboard over the question.
  useEffect(() => {
    if (first && !matchMedia('(pointer: coarse)').matches) field.current?.focus({ preventScroll: true });
  }, [first]);
  return (
    <form
      className="lab-ask"
      onSubmit={(e) => {
        e.preventDefault();
        lab.answer(about, why, words);
      }}
    >
      <label htmlFor={id}>
        {about && !why.startsWith(`"${about}"`) ? (
          <>
            {line ? `Line ${line}: ` : null}
            <q>{about}</q>{' '}
          </>
        ) : null}
        {why}
      </label>
      {offer ? (
        <span className="picks">
          <button type="button" className="press quiet" disabled={lab.busy !== null} onClick={() => lab.answer(about, why, offer)}>
            {offer.startsWith('$') ? `I mean the coin ${offer.slice(1)}` : `Test it ${offer}`}
          </button>
        </span>
      ) : null}
      {lab.pine || (offer && !about) ? null : (
        <span className="small-field">
          <input
            ref={field}
            id={id}
            value={words}
            placeholder={about ? 'Say it another way' : 'Add it here'}
            onChange={(e) => set(e.target.value)}
          />
          <button type="submit" className="press quiet" disabled={!words.trim()}>
            {about ? 'Change it' : 'Add'}
          </button>
        </span>
      )}
    </form>
  );
}
/** Numbers in a sentence stand out, because they are what somebody checks. */
export const Lit = ({
  of,
  sums = false,
}: {
  of: string;
  /** Only what was made or lost: days and counts stay plain. */ sums?: boolean;
}): JSX.Element => (
  <>
    {minus(of)
      .split(sums ? /(\$\d[\d.,]*\d|\$\d|\d[\d.,]*%)/g : /([−+]?\$?\d[\d.,]*\d(?:%|k\b)?|[−+]?\$?\d(?:%|k\b)?)/gi)
      .map((x, i) => (i % 2 ? <b key={i}>{x}</b> : x))}
  </>
);
const Elapsed = ({ since }: { since: Time }): JSX.Element => {
  const s = Math.max(0, Math.floor((useNow() - since) / 1000));
  return (
    <span className="n" aria-hidden>
      {Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}
    </span>
  );
};
/** The clock beside it counts up. Who hears the page is told once, and once more when it takes longer than it usually does. */
const Usual = ({ wait }: { wait: LabWait }): JSX.Element => <>{waitWords(wait.guess, (useNow(5_000) - wait.since) / 1000)}</>;
/** The past of a coin comes once, and whoever asked first waits minutes for it. They see that it goes on, may leave, and lose nothing by it. */
export function Longer({
  wait,
  name,
  stop,
  reads,
}: {
  wait: LabWait;
  name: string;
  stop?: () => void;
  /** Nothing is tested yet: the lab only looks up how far back it could. */ reads?: true;
}): JSX.Element {
  return (
    <div className="lab-longer">
      <i className="lab-runs" aria-hidden />
      <p role="status">
        {reads ? (
          <>
            <b>Looking up how long {name} has been traded.</b> That happens only once, and <Usual wait={wait} /> Nothing is tested yet. You
            can look around the app meanwhile: your words wait here.
          </>
        ) : wait.for === 'past' ? (
          <>
            <b>Fetching the past prices of {name}.</b> That happens only once, and <Usual wait={wait} /> It depends on how long the coin has
            traded and how many others wait too. You can look around the app meanwhile: the test goes on by itself, and its answer waits
            here.
          </>
        ) : (
          <>
            <b>Testing stopped answering.</b> Your test is asked for again until it does. However often that takes, it counts as one try.
          </>
        )}
      </p>
      <Elapsed since={wait.since} />
      {stop && wait.for === 'past' ? (
        <button type="button" className="press quiet" onClick={stop}>
          Stop
        </button>
      ) : null}
    </div>
  );
}
/** Reads the idea, or says why nobody can now. What was typed stays either way. */
export function Go({ lab, name }: { lab: Lab; name: string }): JSX.Element {
  if (lab.reads) return <Longer wait={lab.reads} name={name} stop={() => lab.say(lab.text)} reads />;
  return (
    <footer className="lab-go">
      <button
        type="button"
        className="press"
        disabled={(!lab.isVisitor && !lab.text.trim()) || lab.busy !== null}
        aria-busy={lab.busy === 'read'}
        onClick={() => lab.read()}
      >
        {lab.busy === 'read'
          ? 'Reading it'
          : lab.isVisitor
            ? lab.text.trim()
              ? 'Sign in to test it'
              : 'Sign in to test an idea'
            : 'Read it back to me'}
      </button>
      {lab.away && !lab.no ? (
        <span className="warn" role="status">
          Testing wasn’t answering a moment ago. You can try it: what you type stays here either way.
        </span>
      ) : (
        <span>
          {!lab.text.trim() ? '' : lab.pine ? `On ${name}. ` : lab.isTaken ? `On ${name}, unless you name another coin. ` : ''}
          Nothing is tested before you say yes. You can also paste Pine code from TradingView.
        </span>
      )}
    </footer>
  );
}
const SHARES: readonly (readonly [part: Dec, name: string])[] = [
  ['100', 'All the money'],
  ['50', 'Half'],
  ['25', 'A quarter'],
  ['10', 'A tenth'],
];
/** What they never said. The lab has to put something there, so it stands before the yes as a choice of theirs, and never as a surprise after it. */
function Assumed({ draft, lab }: { draft: LabDraft; lab: Lab }): JSX.Element | null {
  const shows = (what: 'step' | 'part'): boolean => draft.assumed.includes(what) || (!lab.pine && lab.settings[what] !== undefined),
    row = <T extends string>(
      name: string,
      what: 'step' | 'part',
      all: readonly (readonly [T, string])[],
      on: string | null,
    ): JSX.Element | null =>
      shows(what) ? (
        <div role="group" aria-label={name}>
          <span>{name}</span>
          <span className="picks">
            {all.map(([value, says]) => (
              <button
                key={value}
                type="button"
                aria-pressed={on === value}
                disabled={lab.busy !== null}
                onClick={() => lab.choose({ [what]: value })}
              >
                {says}
              </button>
            ))}
          </span>
        </div>
      ) : null,
    left = draft.assumed.length;
  if (!shows('step') && !shows('part')) return null;
  return (
    <section className="lab-assumed">
      <h3>{left ? 'You didn’t say this, so the lab filled it in. Is it right?' : 'You chose this.'}</h3>
      {row('Each trade uses', 'part', SHARES, draft.part)}
      {row(
        'It looks at the price every',
        'step',
        STEPS.map((step) => [step, STEP[step].replace('minutes', 'min')] as const),
        draft.step,
      )}
    </section>
  );
}
export function Understood({ draft, lab, foot }: { draft: LabDraft; lab: Lab; foot?: ReactNode }): JSX.Element {
  const yes = useRef<HTMLButtonElement>(null),
    // How long the prices take was said before the yes. Now the wait itself says it, with what is left.
    notes = lab.waits ? draft.notes.filter((one) => !one.why.startsWith('Not all past prices')) : draft.notes;
  // Whoever types goes on with the same key.
  useEffect(() => yes.current?.focus({ preventScroll: true }), [draft.id]);
  return (
    <div className="lab-back">
      <section>
        <h3 tabIndex={-1}>{lab.waits ? 'This is what is being tested.' : 'This is what will be tested. Is it what you meant?'}</h3>
        <ol>
          {draft.says.map((one) => (
            <li key={one}>
              <Lit of={one} />
            </li>
          ))}
        </ol>
        {notes.length ? (
          <ul className="lab-notes">
            {notes.map((one, i) => (
              <li key={i}>
                {one.line && lab.pine ? `Line ${one.line}: ` : ''}
                {one.about ? <q>{one.about}</q> : null} {one.why}
              </li>
            ))}
          </ul>
        ) : null}
      </section>
      <section>
        <h3>With what</h3>
        <dl className="lab-facts">
          <dt>Money it begins with</dt>
          <dd>{asNamed(draft.money)}</dd>
          {draft.from ? (
            <>
              <dt>Days</dt>
              <dd>{daysWords(draft.from, draft.until)}</dd>
            </>
          ) : null}
          {draft.rates
            ? rateRows(draft.rates).map(([name, says]) => (
                <Fragment key={name}>
                  <dt>{name}</dt>
                  <dd>{says}</dd>
                </Fragment>
              ))
            : null}
        </dl>
        {draft.isMoneyNamed || lab.waits ? null : (
          <p>
            You named no money to begin with, so it is {asNamed(draft.money)}. For another amount,{' '}
            {lab.pine ? 'set initial_capital in strategy(…)' : 'add “start with” and the amount to your words'}.
          </p>
        )}
        <p>The last stretch of these days stays closed, for one final check.</p>
      </section>
      {/* After the yes nothing is asked any more: the lines above say what they chose. */}
      {lab.waits ? null : <Assumed draft={draft} lab={lab} />}
      {draft.cannot ? (
        <p className="warn" role="alert">
          {draft.cannot}
        </p>
      ) : null}
      {lab.reads ? (
        <Longer wait={lab.reads} name={lab.nameOf(draft.coin)} stop={() => lab.say(lab.text)} reads />
      ) : lab.waits === null ? (
        <footer>
          <button
            ref={yes}
            type="button"
            className="press"
            // The same yes would only be refused again. What stands above says what does help.
            disabled={!!draft.cannot || lab.busy !== null || !!lab.no?.loses || !!lab.no?.seen}
            aria-busy={lab.busy === 'test'}
            onClick={() => lab.yes()}
          >
            {lab.busy === 'test' ? 'Starting the test' : 'Yes, test this'}
          </button>
          {foot}
        </footer>
      ) : (
        <Longer wait={lab.waits} name={lab.nameOf(draft.coin)} stop={() => lab.say(lab.text)} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- the answer

const LUCK = 'Only luck?',
  BRIEF: ReadonlySet<string> = new Set([LUCK, 'On new days?']);
export function Answer({
  test,
  result: r,
  name,
  lab,
  brief = false,
}: {
  test: LabTest;
  result: LabResult;
  name: string;
  lab: Lab;
  /** Over a form: only what it is worth, so that the form stays near. */
  brief?: boolean;
}): JSX.Element {
  const [a, b, c] = answerOf(r),
    broke = brokeWords(r),
    missed = missedWords(r),
    // The days kept back are those of the coin it was first tried on.
    kept = lab.idea && lab.idea.coin === test.coin ? lab.idea.kept : null,
    asked = askedOf(test, r, name, kept, known(lab.rows)?.find((one) => one.kind === 'final') ?? null),
    // The first question answers it already.
    open = openWords(r) === asked[0]?.[1] ? null : openWords(r);
  return (
    <div className="lab-answer">
      {test.kind === 'final' ? <small>The final check, on the days nobody had looked at</small> : null}
      {/* Over the form it is the form that was opened. */}
      <h2 ref={brief ? undefined : land} tabIndex={-1}>
        {a} <b className={resultTone(r)}>{b}</b> {c}
      </h2>
      {isReal(r) ? null : <p className="lab-heed">{UNREAL}</p>}
      {open ? <p className="lab-heed">{open}</p> : null}
      {broke ? <p className="lab-heed">{broke}</p> : null}
      {missed ? <p className="lab-heed">{missed}</p> : null}
      <dl className="lab-asked">
        {(brief ? asked.filter(([asks]) => BRIEF.has(asks)) : asked).map(([asks, says]) => (
          <div key={asks}>
            <dt>{asks}</dt>
            <dd>
              <Lit of={says} sums={asks !== LUCK} />
            </dd>
          </div>
        ))}
      </dl>
      {test.madeUp ? <p className="lab-heed">The prices here are made up, so this says nothing about the real {name}.</p> : null}
    </div>
  );
}
export function Waiting({ test, lab }: { test: LabTest | null; lab: Lab }): JSX.Element {
  // The lab writes a test down before it begins and takes it up again by itself, so while nobody answers there is nothing to do and nothing lost.
  if (lab.away || lab.test.is === 'old' || lab.test.is === 'unknown')
    return (
      <div className="lab-answer waits" role="status">
        <h2 ref={land} tabIndex={-1}>
          Your test is waiting.
        </h2>
        <p>
          Testing isn’t answering right now. The test is written down and goes on by itself, so you can leave this page. It’s no second try.
        </p>
        <i className="lab-runs" aria-hidden />
      </div>
    );
  return (
    <div className="lab-answer waits" role="status">
      <h2 ref={land} tabIndex={-1}>
        Going through every day…
      </h2>
      <p>
        {test
          ? `${day(test.from)} to ${lastDay(test.until)}, one candle after another, with every cost taken off each trade.`
          : 'One candle after another, with every cost taken off each trade.'}
      </p>
      <i className="lab-runs" aria-hidden />
    </div>
  );
}
export const Failed = ({ words, ours, lab }: { words: string; ours: boolean; lab: Lab }): JSX.Element => (
  <div className="lab-answer" role="alert">
    <h2 ref={land} tabIndex={-1}>
      There is no answer.
    </h2>
    <p>{words}</p>
    <p className="picks">
      {ours ? (
        <button
          type="button"
          className="press"
          disabled={lab.busy !== null}
          aria-busy={lab.busy !== null}
          onClick={() => (lab.now?.kind === 'final' ? lab.final() : lab.again({}))}
        >
          {lab.busy ? 'Starting the test' : 'Test it again'}
        </button>
      ) : (
        <button type="button" className="press quiet" onClick={() => lab.fresh(lab.now?.words ?? lab.text, lab.now?.idea ?? null)}>
          Change the words
        </button>
      )}
    </p>
  </div>
);
/** The answer as somebody would say it. A phone hands it to the app they choose, and only their press sends it. */
export function Copy({
  test,
  result,
  name,
  send = false,
}: {
  test: LabTest;
  result: LabResult;
  name: string;
  send?: boolean;
}): JSX.Element {
  const [done, set] = useState<'copied' | 'not' | null>(null),
    shares = send && typeof navigator.share === 'function';
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => set(null), 1800);
    return () => clearTimeout(t);
  }, [done]);
  const go = (): void => {
    const text = toldWords(test, result, name);
    // Closing the phone's own sheet is no fault.
    if (shares) return void navigator.share({ text }).catch(() => undefined);
    void navigator.clipboard.writeText(text).then(
      () => set('copied'),
      () => set('not'),
    );
  };
  return (
    <button type="button" className="press quiet" aria-live="polite" onClick={go}>
      {done === 'copied' ? 'Copied' : done === 'not' ? 'Couldn’t copy' : shares ? 'Send the answer' : 'Copy the answer'}
    </button>
  );
}

// ---------------------------------------------------------------- what it cost

export function Costs({ result: r, test }: { result: LabResult; test: LabTest }): JSX.Element {
  const rows = costRows(r, test.rates),
    runs = falls(r.gross, rows),
    all = ['0', r.gross, r.net, ...runs.map((x) => x.to)].map(toPixel),
    lo = Math.min(...all),
    span = Math.max(...all) - lo || 1,
    bar = (a: Dec, b: Dec): { left: string; width: string } => {
      const [p, q] = [toPixel(a), toPixel(b)].sort((x, y) => x - y) as [number, number];
      return { left: `${((p - lo) / span) * 100}%`, width: `max(1.5px, ${((q - p) / span) * 100}%)` };
    },
    line = (key: string, name: string, of: Dec, from: Dec, to: Dec, className = '', says = of, tone = toneOf(of)): JSX.Element => (
      <li key={key} className={className}>
        <span className="name">{name}</span>
        <i aria-hidden>
          <u style={{ left: `${(-lo / span) * 100}%` }} />
          <s className={tone} style={bar(from, to)} />
        </i>
        <span className={`n ${className ? tone : ''}`}>{exact(says)}</span>
      </li>
    );
  return (
    <ul className="lab-costs">
      {line('gross', 'Before any cost', r.gross, '0', r.gross, 'sum', undefined, toneIn(r, r.gross))}
      {rows.map((one, i) => line(one.key, one.name, one.adds, runs[i]!.from, runs[i]!.to, '', one.says))}
      {line('net', 'What is left', r.net, '0', r.net, 'sum', undefined, resultTone(r))}
    </ul>
  );
}
export const costHead = (r: LabResult): string =>
  isZero(costsOf(r)) ? '' : `${exact(costsOf(r), false)} on ${countOf(r.trades, 'trade')}`;

// ---------------------------------------------------------------- luck, and how much it can hurt

/** A hundred lines for a hundred plays of the same idea at random moments. The lit ones did at least as well: many of them mean luck. */
const Luck = ({ of }: { of: number }): JSX.Element => (
  <span className="lab-hundred" role="img" aria-label={`${of} of 100 did at least as well`}>
    {Array.from({ length: 100 }, (_, i) => (
      <i key={i} className={i < of ? 'on' : ''} />
    ))}
  </span>
);
const RANK = { bad: 0, watch: 1, not_known: 2, good: 3 } as const;
export function Trust({ result: r, test }: { result: LabResult; test: LabTest }): JSX.Element {
  const [whole, open] = useState(false),
    n = r.trust?.luckIn100 ?? null,
    luck = luckWords(r),
    // What luck did stands above, drawn. The same in a line of the list would only be longer.
    all = (r.trust?.checks ?? [])
      .filter((one) => n === null || one.name !== 'random_moments')
      .sort((a, b) => RANK[a.state] - RANK[b.state]),
    passed = all.filter((one) => one.state === 'good').length;
  return (
    <>
      {n === null ? null : <Luck of={n} />}
      <p className="words">
        {luck ? (
          <>
            <Lit of={luck} />{' '}
          </>
        ) : null}
        {test.kind === 'try' ? triesWords(test.nr) : 'These days were opened once. They prove nothing a second time.'}
      </p>
      {r.trust ? (
        <ul className="lab-checks">
          {all
            .filter((one) => whole || one.state !== 'good')
            .map((one) => (
              <li key={one.name} className={one.state}>
                <i aria-hidden>{CHECK[one.state][0]}</i>
                <span>
                  <b>{checkName(one.name)}</b>
                  <span className="unseen">{CHECK[one.state][1]}.</span>
                  <small>
                    <Lit of={one.says} />
                  </small>
                </span>
              </li>
            ))}
          {passed ? (
            <li className="good">
              <i aria-hidden>{CHECK.good[0]}</i>
              <button type="button" aria-expanded={whole} onClick={() => open(!whole)}>
                {whole ? 'Hide what it passed' : `${countOf(passed, 'more check')} passed`}
              </button>
            </li>
          ) : null}
        </ul>
      ) : (
        <p className="words">Whether this was luck isn’t known.</p>
      )}
    </>
  );
}
export function Hurts({ result: r }: { result: LabResult }): JSX.Element {
  const h = r.hurts,
    line = (name: string, of: ReactNode, tone = 'down'): JSX.Element => (
      <Fragment key={name}>
        <dt>{name}</dt>
        <dd className={tone}>{of}</dd>
      </Fragment>
    );
  return (
    <>
      <dl className="lab-facts">
        {h?.day && h.day !== 'none' ? line(`Worst day, ${day(h.day.at)}`, `${dollars(h.day.usd)} · ${pct(h.day.percent, 1, false)}`) : null}
        {line(
          'Worst fall from its highest point',
          `${r.fall ? `${dollars(r.fall)} · ` : ''}${pct(abs(r.fallPercent), 1, false)}`,
          isZero(r.fallPercent) ? '' : 'down',
        )}
        {h?.underMs ? line('Longest under an earlier high', `${heldFor(h.underMs)}${h.stillUnder ? ' so far' : ''}`, '') : null}
        {r.row?.trades ? line('Most losses one after another', `${r.row.trades} · ${dollars(abs(r.row.usd))}`) : null}
        {h?.stop ? line('One trade that ends at its stop', dollars(h.stop)) : null}
        {h?.jump ? line('If it jumps to 5 times the stop', dollars(h.jump)) : null}
        {h?.shuffled
          ? line('With its days shuffled, 1 in 20 fell', `${dollars(h.shuffled.usd)} · ${pct(h.shuffled.percent, 1, false)}`)
          : null}
        {r.skipped.count ? line('Entries that didn’t happen', r.skipped.count, '') : null}
      </dl>
      {h ? null : <p className="words">More than that isn’t known.</p>}
      {r.skipped.why ? <p className="words dim">{r.skipped.why}</p> : null}
    </>
  );
}

// ---------------------------------------------------------------- the days kept back

/** The final check, where its days lie. It works once, and it says so before anybody can press. */
export function Kept({ lab, idea, test, row }: { lab: Lab; idea: LabIdea; test: LabTest; row: LabRow | null }): JSX.Element {
  /** Null: not asked yet. False: they said not yet, so the focus goes back to the button that asked. */
  const [sure, set] = useState<boolean | null>(null),
    { kept } = idea,
    twins = twinsOf(idea, known(lab.ideas) ?? []),
    lost = test.state.is === 'done' && (cmp(test.state.result.net, '0') <= 0 || !isReal(test.state.result));
  useEffect(() => set(null), [test.id]);
  if (kept.state === 'opened')
    return (
      <div className="lab-seal open">
        <b>Final check used</b>
        <span>{daysWords(kept.from, kept.until)}</span>
        {row?.netPercent ? <strong className={lineTone(row.netPercent, row.verdict)}>{pct(row.netPercent)}</strong> : null}
        {row ? (
          <button type="button" className="press quiet" onClick={() => lab.open(row.id)}>
            See it
          </button>
        ) : null}
      </div>
    );
  if (kept.state === 'spoiled')
    return (
      <div className="lab-seal">
        <b>Final check lost</b>
        <span>
          You have seen some of these days with another idea since, so they can’t show any more whether this one works on new days.
        </span>
      </div>
    );
  return (
    <div className="lab-seal">
      <b>
        <svg viewBox="0 0 16 16" aria-hidden>
          <path d="M4 7.500h8v6H4zM5.500 7.500V5.200a2.500 2.500 0 0 1 5 0v2.300" />
        </svg>
        Kept back
      </b>
      <span>{daysWords(kept.from, kept.until)}</span>
      {sure ? (
        <>
          <span ref={land} tabIndex={-1}>
            <em>This works once.</em> After it these days are seen, and no change to the idea can be checked on them again.
          </span>
          {twins.length ? (
            <span>
              <em>
                {ideasSaid(twins.map((one) => one.name))} {twins.length === 1 ? 'loses its' : 'lose their'} final check with it.
              </em>{' '}
              {twins.length === 1 ? 'It waits' : 'They wait'} for the same days.
            </span>
          ) : null}
          <button type="button" className="press" disabled={lab.busy !== null} aria-busy={lab.busy === 'final'} onClick={lab.final}>
            {lab.busy === 'final' ? 'Opening them' : 'Open these days'}
          </button>
          <button type="button" className="press quiet" onClick={() => set(false)}>
            Not yet
          </button>
        </>
      ) : (
        <>
          <span>
            {lost
              ? 'Nobody has looked at these days. Save them for a version that makes money.'
              : 'Nobody has looked at these days. They show whether it works on what you never saw.'}
          </span>
          <button type="button" className="press quiet" autoFocus={sure === false} onClick={() => set(true)}>
            Final check, once
          </button>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- one number changed, and what was tried

export function Numbers({ lab, test }: { lab: Lab; test: LabTest }): JSX.Element {
  const root = lab.idea?.coin ?? test.coin;
  return test.coin === root ? (
    <Change lab={lab} test={test} />
  ) : (
    <p className="words">Its numbers are changed on {root}, where it began.</p>
  );
}
function Change({ lab, test }: { lab: Lab; test: LabTest }): JSX.Element {
  const [typed, set] = useState<Readonly<Record<string, string>>>({});
  useEffect(() => set({}), [test.id]);
  const valueOf = (one: LabNumber): string => typed[one.key] ?? one.value,
    isWrong = (one: LabNumber): boolean =>
      !isDec(valueOf(one)) ||
      (one.unit !== '' && cmp(valueOf(one), '0') <= 0) ||
      (one.unit === 'candles' && !/^\d{1,3}$/.test(valueOf(one))),
    changed = test.numbers.filter((one) => isWrong(one) || cmp(valueOf(one), one.value) !== 0),
    ready = changed.length > 0 && !test.numbers.some(isWrong) && lab.busy === null,
    go = (): void => {
      if (ready) lab.again(Object.fromEntries(test.numbers.map((one) => [one.key, plain(valueOf(one))])));
    };
  return (
    <div className="lab-numbers">
      <div className="lab-fields">
        {test.numbers.map((one) => (
          <Amount
            key={one.key}
            name={one.name}
            value={valueOf(one)}
            unit={one.unit}
            wrong={isWrong(one)}
            set={(v) => set((was) => ({ ...was, [one.key]: v }))}
            enter={go}
          />
        ))}
      </div>
      <button type="button" className="press" disabled={!ready} aria-busy={lab.busy === 'test'} onClick={go}>
        {lab.busy === 'test' ? 'Testing' : 'Test again'}
      </button>
    </div>
  );
}
export function Tries({ lab, rows }: { lab: Lab; rows: readonly LabRow[] }): JSX.Element {
  return (
    <ul className="lab-tries">
      {rows.map((one) => (
        <li key={one.id} className={one.id === lab.at ? 'on' : ''}>
          <button type="button" className="item" aria-current={one.id === lab.at || undefined} onClick={() => lab.open(one.id)}>
            <span className="name">{one.kind === 'final' ? 'Final check' : `Try ${one.nr}`}</span>
            <span className="n">
              {one.state === 'running' ? (
                'Testing'
              ) : one.netPercent ? (
                <b className={lineTone(one.netPercent, one.verdict)}>{pct(one.netPercent)}</b>
              ) : (
                'No answer'
              )}
            </span>
            <span className="lab-told">{apartWords(one) || (one.verdict ? VERDICT[one.verdict] : '')}</span>
          </button>
          {one.id !== lab.at && one.state === 'done' && one.kind === 'try' ? (
            <button
              type="button"
              className="lab-beside"
              aria-pressed={lab.beside === one.id}
              onClick={() => lab.compare(lab.beside === one.id ? null : one.id)}
            >
              Compare
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
/** Two answers side by side, with the same words in the same order. */
export function Versus({ tests: [x, y], a, b }: { tests: readonly [LabTest, LabTest]; a: LabResult; b: LabResult }): JSX.Element {
  const names = [x, y].map((one) => (one.kind === 'final' ? 'Final check' : `Try ${one.nr}`)),
    /** Only what they were told differently: the rest is the same idea. */
    told = x.numbers.flatMap((one, i) => {
      const other = y.numbers[i];
      return other && other.name === one.name && other.value !== one.value ? [[one, other] as const] : [];
    });
  const row = (name: string, of: (r: LabResult) => ReactNode, tone?: (r: LabResult) => string): JSX.Element => (
    <tr key={name}>
      <th scope="row">{name}</th>
      <td className={tone?.(a)}>{of(a)}</td>
      <td className={tone?.(b)}>{of(b)}</td>
    </tr>
  );
  return (
    <table className="lab-versus">
      <thead>
        <tr>
          <th>
            <span className="unseen">What is compared</span>
          </th>
          <th scope="col">{names[0]}</th>
          <th scope="col">{names[1]}</th>
        </tr>
      </thead>
      <tbody>
        {told.map(([one, other]) => (
          <tr key={one.key}>
            <th scope="row">{one.name}</th>
            <td>{withUnit(one)}</td>
            <td>{withUnit(other)}</td>
          </tr>
        ))}
        {row('After costs', (r) => exact(r.net), resultTone)}
        {row('Before costs', (r) => exact(r.gross))}
        {row('Costs', (r) => exact(costsOf(r), false))}
        {row('Just holding', (r) => exact(r.held))}
        {row('Worst fall', (r) => pct(abs(r.fallPercent), 1, false))}
        {row('Trades', (r) => r.trades)}
        {row('Luck did as well', (r) => (typeof r.trust?.luckIn100 === 'number' ? `${r.trust.luckIn100} of 100` : 'Too few to tell'))}
        {row('Made money', (r) => `${r.won} of ${r.trades}`)}
        {row('Verdict', (r) => (r.trust ? VERDICT[r.trust.verdict] : 'Not known'))}
      </tbody>
    </table>
  );
}

// ---------------------------------------------------------------- lists

export function Trades({ result: r, most = Infinity }: { result: LabResult; most?: number }): JSX.Element {
  if (!r.list.length) return <p className="words">It never bought or sold anything.</p>;
  const dayOf = dayAmong(r.list[0]!.inAt, r.list.at(-1)!.inAt);
  return (
    <table className="lab-trades">
      <thead>
        <tr>
          <th scope="col">In</th>
          <th scope="col">Held</th>
          <th scope="col">Out</th>
          <th scope="col">After costs</th>
        </tr>
      </thead>
      <tbody>
        {[...r.list]
          .reverse()
          .slice(0, most)
          .map((one) => (
            <tr key={one.n}>
              <td>
                {dayOf(one.inAt)} {one.side === 'short' ? 'short' : ''}
              </td>
              <td>{heldFor(one.outAt - one.inAt)}</td>
              <td>{ENDED[one.ended]}</td>
              <td className={toneOf(one.net)}>{exact(one.net)}</td>
            </tr>
          ))}
      </tbody>
    </table>
  );
}
export function Ideas({ lab, on }: { lab: Lab; on?: string | null }): JSX.Element {
  const all = known(lab.ideas),
    why = whyOf(lab.ideas, 'Reading your ideas.');
  if (!all)
    return (
      <>
        <p className="words">{lab.isVisitor ? 'Sign in, and every idea you test stays here with how often you tried it.' : why}</p>
        {lab.goesOn ? <OnItsWay first /> : null}
      </>
    );
  if (!all.length)
    return lab.unfinished ? (
      <Unfinished lab={lab} />
    ) : lab.goesOn ? (
      <OnItsWay first />
    ) : (
      <p className="words">None yet. Every idea you test stays here, with how often you tried it.</p>
    );
  return (
    <>
      <Unfinished lab={lab} />
      {lab.goesOn ? <OnItsWay /> : null}
      {all.map((one) => (
        <IdeaLine key={one.id} lab={lab} one={one} on={one.id === on} />
      ))}
    </>
  );
}
const OnItsWay = ({ first = false }: { first?: boolean }): JSX.Element => (
  <p className="words" role="status">
    {first ? 'Your test' : 'One more'} is on its way. It waits for the past prices of its coin, and then comes in here by itself.
  </p>
);
/** The app was closed while the first prices came. The words go back into the field, and only another yes tests them. */
const Unfinished = ({ lab }: { lab: Lab }): JSX.Element | null =>
  lab.unfinished ? (
    <button type="button" className="item lab-idea" onClick={() => lab.fresh(lab.unfinished!.words)}>
      <Face of={lab.unfinished.coin} />
      <span className="name">
        <span>{lab.unfinished.words}</span>
        <small>Not tested yet. Press to go on.</small>
      </span>
    </button>
  ) : null;
/** Deleting is asked once, because nothing brings it back. That the tries stay is said before, and the lab says it again after. */
export function Forget({ lab }: { lab: Lab }): JSX.Element | null {
  /** False: they kept it, so the focus goes back to the button that asked. */
  const [sure, set] = useState<boolean | null>(null),
    { idea } = lab;
  useEffect(() => set(null), [idea?.id]);
  if (!idea) return null;
  const n = idea.tries.market;
  return sure ? (
    <div className="lab-forget" role="group" aria-label="Delete this idea">
      <p>
        <b>Delete this idea for good?</b> Your words, its tests and their results go. That you tried {n === 1 ? 'once' : `${n} times`} on{' '}
        {idea.coin} stays, because otherwise luck would soon look like skill.
      </p>
      <button type="button" className="press" disabled={lab.busy !== null} aria-busy={lab.busy === 'forget'} onClick={lab.forget}>
        {lab.busy === 'forget' ? 'Deleting' : 'Delete for good'}
      </button>
      <button type="button" className="press quiet" autoFocus onClick={() => set(false)}>
        Keep it
      </button>
    </div>
  ) : (
    <button type="button" className="item lab-words" autoFocus={sure === false} onClick={() => set(true)}>
      Delete this idea
    </button>
  );
}
/** What is left of it, in the lab's own words. */
export const Gone = ({ lab }: { lab: Lab }): JSX.Element | null =>
  lab.gone ? (
    <p className="lab-gone" role="status">
      {lab.gone}
    </p>
  ) : null;
function IdeaLine({ lab, one, on }: { lab: Lab; one: LabIdea; on: boolean }): JSX.Element {
  const rows = known(useLive(lab.part.tests(one.id))),
    last = rows?.find((r) => r.state === 'done') ?? null,
    newest = rows?.[0];
  return (
    <button
      type="button"
      className={`item lab-idea${on ? ' on' : ''}`}
      disabled={!newest}
      onClick={() => newest && lab.open(last?.id ?? newest.id)}
    >
      <Face of={one.coin} />
      <span className="name">
        {/* The words of the result beside them. An idea may have begun with others. */}
        <span>{(last ?? newest)?.name ?? one.name}</span>
        <small>
          {/* Its words may name the coin it was tried on first. */}
          On {one.coin} · {countOf(one.tries.idea, 'try').replace('trys', 'tries')} · {KEPT[one.kept.state]}
        </small>
      </span>
      <span className="n">
        {last?.netPercent ? <b className={lineTone(last.netPercent, last.verdict)}>{pct(last.netPercent)}</b> : null}
        <small>{last?.verdict ? VERDICT[last.verdict] : newest?.state === 'running' ? 'Testing' : ''}</small>
      </span>
    </button>
  );
}
/** The same idea where it was never tried. One market at a time: each is a try there, and somebody chose it. */
export function Elsewhere({ lab, test }: { lab: Lab; test: LabTest }): JSX.Element {
  const live = useLive(lab.part.elsewhere(test.id)),
    all = known(live),
    why = whyOf(live, 'Reading where else you tried it.'),
    tried = new Set([test.coin, ...(all?.rows.map((one) => one.coin) ?? []), ...(all?.without ?? [])]),
    next = lab.coins.filter((one) => !tried.has(one)).slice(0, 5),
    [asked, set] = useState<string | null>(null);
  return (
    <>
      {all && all.rows.length + all.without.length < 2 ? (
        <p className="words">
          {next.length
            ? 'An idea that only works on one coin may just fit its past. Press one to try it there.'
            : `Only tried on ${test.coin} so far.`}
        </p>
      ) : all ? (
        <ul className="lab-else">
          {all.rows.map((one) => (
            <li key={one.test}>
              {/* The button they tried it with is gone by now. */}
              <button
                ref={one.coin === asked ? land : undefined}
                type="button"
                className="item"
                disabled={one.test === test.id}
                onClick={() => lab.open(one.test)}
              >
                <Face of={one.coin} />
                <span className="name">{one.coin}</span>
                <span className="n">
                  <b className={lineTone(one.netPercent, one.verdict)}>{pct(one.netPercent)}</b>
                </span>
                <span className="n dim">held {pct(one.coinPercent)}</span>
                <span className="lab-told">{VERDICT[one.verdict]}</span>
              </button>
            </li>
          ))}
          {all.without.map((one) => (
            <li key={one} className="item">
              <Face of={one} />
              <span className="name">{one}</span>
              <span className="n dim">No answer yet</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="words">{why}</p>
      )}
      {lab.waits && lab.busy === 'also' ? <Longer wait={lab.waits} name={lab.nameOf(asked ?? '')} /> : null}
      {next.length ? (
        <div className="picks lab-next" role="group" aria-label="Try it on another coin">
          {next.map((one) => (
            <button
              key={one}
              type="button"
              disabled={lab.busy !== null}
              aria-busy={lab.busy === 'also' && asked === one}
              onClick={() => {
                set(one);
                lab.also(one);
              }}
            >
              {lab.busy === 'also' && asked === one ? `Testing ${one}` : one}
            </button>
          ))}
        </div>
      ) : null}
      {/* Under the next coin to press, which would otherwise be out of sight after the first one. */}
      {(all && all.rows.length > 1 ? all.says : []).map((one) => (
        <p key={one} className="words">
          <Lit of={one} />
        </p>
      ))}
    </>
  );
}
