/** The pieces of the room that the desktop and the phone share: the field, the wait, the answer, and what stands beside it. */
import { useEffect, useId, useRef, useState, type JSX } from 'react';
import { cmp, sub, toPixel } from '../../base/dec.ts';
import { useNow } from '../../base/use-live.ts';
import type { FollowAnswer, FollowExample, FollowLook, FollowRange, FollowState, FollowTerms } from '../../plug/follow.ts';
import { moneyWrong, type Follow } from './state.ts';
import {
  apartWords,
  cannotWords,
  certainWords,
  clockOf,
  count,
  day,
  dollars,
  factsOf,
  gainOf,
  headOf,
  lateWords,
  many,
  OVER,
  partWords,
  QUIET,
  rangeWords,
  reasonsOf,
  rowWords,
  shortDay,
  shortOf,
  termsWords,
  theirsWords,
  toldWords,
  toneOf,
  tookWords,
  usedUp,
  verdictWords,
  waitsWords,
  wayAhead,
  wayOf,
} from './words.ts';
import { Way } from './way.tsx';

const DAYS = [30, 90, 180] as const;
const DELAYS = [0, 10, 60, 300] as const;

/** One line: whom, with how much, for how long and how late. Every part of it is a part of the question. */
export function Ask({ follow: f, phone = false }: { follow: Follow; phone?: boolean }): JSX.Element {
  const id = useId(),
    { terms: t } = f;
  return (
    <form
      className="fo-ask"
      onSubmit={(e) => {
        e.preventDefault();
        f.go();
      }}
    >
      <label className="fo-field" htmlFor={id}>
        <span className="unseen">A trader’s public address</span>
        <input
          id={id}
          value={f.text}
          placeholder={phone ? 'Paste a trader’s address: 0x…' : 'Paste a trader’s public address, 0x…, or the link of a page about them'}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          enterKeyHint="go"
          aria-invalid={f.no !== null}
          onChange={(e) => f.say(e.target.value)}
          onPaste={(e) => {
            if (f.paste(e.clipboardData.getData('text'))) e.preventDefault();
          }}
          autoFocus={!phone && !matchMedia('(pointer: coarse)').matches}
        />
      </label>
      <button type="submit" className="press" disabled={f.away || f.busy !== null || !f.text.trim()}>
        {f.busy === 'ask' ? 'Asking' : f.isVisitor ? 'Sign in and look' : 'Look'}
      </button>
      <div className="fo-terms">
        <span className={`fo-money${moneyWrong(t.money) ? ' wrong' : ''}`}>
          <label htmlFor={`${id}m`}>With</label>
          <u>$</u>
          <input
            id={`${id}m`}
            inputMode="decimal"
            autoComplete="off"
            value={t.money}
            aria-invalid={moneyWrong(t.money)}
            style={{ width: `${Math.max(2, t.money.length) + 0.6}ch` }}
            onChange={(e) => f.type(e.target.value.replace(/[^\d.]/g, ''))}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || f.text.trim()) return;
              e.preventDefault();
              f.set({});
            }}
            onFocus={(e) => e.target.select()}
          />
        </span>
        <Picks label="How many days back" of={DAYS} on={t.days} says={(n) => `${n} days`} pick={(days) => f.set({ days })} />
        <Picks
          label="How much later than they"
          of={DELAYS}
          on={t.delaySeconds}
          says={(n) => (n === 0 ? 'At once' : n < 60 ? `${n} s later` : `${n / 60} min later`)}
          pick={(delaySeconds) => f.set({ delaySeconds })}
        />
      </div>
      {f.no || f.away ? (
        <p className="fo-no" role="alert">
          {f.no ?? 'Reading traders isn’t open right now. What you looked at before still stands here.'}
        </p>
      ) : f.said ? (
        <p className="fo-no" role="status">
          {f.said}
        </p>
      ) : null}
    </form>
  );
}
function Picks({
  label,
  of,
  on,
  says,
  pick,
}: {
  label: string;
  of: readonly number[];
  on: number;
  says(n: number): string;
  pick(n: number): void;
}): JSX.Element {
  return (
    <span className="picks" role="group" aria-label={label}>
      {of.map((n) => (
        <button key={n} type="button" aria-pressed={n === on} onClick={() => pick(n)}>
          {says(n)}
        </button>
      ))}
    </span>
  );
}

const EXAMPLE: Readonly<Record<FollowExample, string>> = {
  holder: 'One that gained, and little of it was left',
  scalper: 'One that gained, and you would have lost',
  machine: 'One nobody can say anything about',
};
export function Examples({ follow: f }: { follow: Follow }): JSX.Element {
  return (
    <>
      {(Object.keys(EXAMPLE) as FollowExample[]).map((one) => (
        <button key={one} type="button" className="item fo-example" aria-pressed={f.example === one} onClick={() => f.show(one)}>
          {EXAMPLE[one]}
        </button>
      ))}
    </>
  );
}

/** Whom they look at, when, and what can be done with it. */
export function Whose({ follow: f, look }: { follow: Follow; look: FollowLook }): JSX.Element {
  const answer = look.state.is === 'ready' ? look.state.answer : null,
    [sure, ask] = useState(false);
  return (
    <header className="fo-whose">
      <p>
        {f.example ? (
          <b>A made-up trader, to show what you get</b>
        ) : (
          <b className="n" title={look.address}>
            {shortOf(look.address)}
          </b>
        )}
        {answer ? (
          <span>
            {shortDay(answer.from)} to {day(answer.until)}, {termsWords(look.terms)}
          </span>
        ) : (
          <span>{termsWords(look.terms)}</span>
        )}
      </p>
      {f.example ? null : sure ? (
        <span>
          <em>Delete this trader and all that was read?</em>
          <button type="button" className="press quiet down" disabled={f.busy !== null} onClick={() => void f.forget()}>
            Delete
          </button>
          <button type="button" className="press quiet" onClick={() => ask(false)}>
            Keep
          </button>
        </span>
      ) : (
        <span>
          {answer ? <Copy answer={answer} /> : null}
          {look.state.is !== 'reading' ? (
            <button type="button" className="press quiet" disabled={f.busy !== null || f.away} onClick={f.again}>
              Read again
            </button>
          ) : null}
          <button type="button" className="press quiet" onClick={() => ask(true)}>
            Delete
          </button>
        </span>
      )}
    </header>
  );
}
function Copy({ answer }: { answer: FollowAnswer }): JSX.Element {
  const [done, set] = useState<'copied' | 'not' | null>(null);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => set(null), 1800);
    return () => clearTimeout(t);
  }, [done]);
  return (
    <button
      type="button"
      className="press quiet"
      aria-live="polite"
      onClick={() =>
        void navigator.clipboard.writeText(toldWords(answer)).then(
          () => set('copied'),
          () => set('not'),
        )
      }
    >
      {done === 'copied' ? 'Copied' : done === 'not' ? 'Couldn’t copy' : 'Copy the answer'}
    </button>
  );
}

/** Both ends in one size, and directly under them why their result and yours are apart. */
export function Answer({ look, answer: a }: { look: FollowLook; answer: FollowAnswer }): JSX.Element {
  const head = headOf(a),
    why = reasonsOf(a);
  if (a.verdict === 'cannot' || !a.between) {
    const [reason, next] = cannotWords(a.cannot);
    return (
      <div className="fo-answer cannot">
        <h2>
          <b>{head.lit}</b> {head.ends}
        </h2>
        <p className="fo-lead">{reason}</p>
        <p>{next}</p>
      </div>
    );
  }
  return (
    <div className="fo-answer">
      <h2>
        {head.begins} <b className={`n ${head.tone}`}>{head.lit}</b>
      </h2>
      <p className="fo-lead">
        {verdictWords(a)} That is <b className="n">{partWords(a.between, a.money)}</b>.
        {a.few && a.orders ? ` It rests on only ${many(a.orders.closed, 'finished trade')}, so it may just as well be luck.` : ''}
      </p>
      <p>
        {theirsWords(a.trader)}{' '}
        {usedUp(a) ? (
          <b>{OVER}</b>
        ) : why ? (
          <>
            {why.begins}:{' '}
            {why.all.map((one, i) => (
              <span key={one.words}>
                {i ? ', and ' : ''}
                {one.words}, <b className="n">{one.amount}</b>
              </span>
            ))}
            .
          </>
        ) : null}
      </p>
      <small>
        {apartWords(look.terms)}
        {a.stoppedAt === null ? '' : ` Half your money was gone on ${shortDay(a.stoppedAt)}, and it ended there.`}
      </small>
    </div>
  );
}
/** What stands against the gain, in the size of a figure that counts. */
export function Facts({ answer }: { answer: FollowAnswer }): JSX.Element {
  return (
    <dl className="fo-facts">
      {factsOf(answer).map((one) => (
        <div key={one.name} className={one.heed ? 'heed' : ''}>
          <dt>{one.name}</dt>
          <dd className="n">{one.value}</dd>
          <dd>{one.more}</dd>
        </div>
      ))}
    </dl>
  );
}
export const Bridge = ({ look, answer }: { look: FollowLook; answer: FollowAnswer }): JSX.Element => (
  <Way rows={wayOf(answer, look.terms)} label="From what they made to what you would have made" />
);

/** Minutes go by. It says what is being read, how long that takes, that nobody has to stay, and what is certain already. */
export function Reading({ look, state: s }: { look: FollowLook; state: Extract<FollowState, { is: 'reading' }> }): JSX.Element {
  const now = useNow(),
    went = now - look.askedAt,
    step = (name: string, is: 'done' | 'now' | 'next', more: string): JSX.Element => (
      <li className={is} aria-current={is === 'now' ? 'step' : undefined}>
        <b>{name}</b>
        <span>{more}</span>
      </li>
    ),
    prices = s.at === 'prices';
  return (
    <div className="fo-answer reading">
      <h2>
        {s.at === 'waits' && s.before > 0 ? 'Waiting for a turn' : prices ? 'Reading the prices of that time' : 'Reading their trades'}
      </h2>
      <p className="fo-lead" role="status">
        {tookWords(went)} You can leave: it goes on without you, and the answer waits here.
      </p>
      <i
        className="fo-bar"
        role="progressbar"
        aria-label="How much is read"
        aria-valuenow={s.percent}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <s style={{ width: `${Math.max(2, s.percent)}%` }} />
      </i>
      <ol className="fo-steps">
        {step(
          'Their trades',
          prices ? 'done' : 'now',
          prices && s.soFar
            ? many(s.soFar.trades, 'trade')
            : s.at === 'waits'
              ? waitsWords(s.before)
              : `${count(look.terms.days)} days of them`,
        )}
        {step(
          'The prices of those moments',
          prices ? 'now' : 'next',
          prices
            ? `${Math.round(((s.percent - 40) / 55) * 100)}% read`
            : `What you would have paid ${lateWords(look.terms.delaySeconds).toLowerCase()}`,
        )}
        {step('Your result', 'next', 'After every cost, from the worst to the best')}
        <li className="fo-clock n" aria-label="Time so far">
          {clockOf(went)}
        </li>
      </ol>
      {s.soFar ? (
        <p className="fo-certain">
          <b>Certain already.</b> {certainWords(s.soFar, now).join(' ')} That is theirs: how much of it would have been yours comes next.
        </p>
      ) : null}
    </div>
  );
}
export const BridgeAhead = ({ look, state }: { look: FollowLook; state: Extract<FollowState, { is: 'reading' }> }): JSX.Element => (
  <Way rows={wayAhead(state.soFar, look.terms)} label="What will come off what they made" waits />
);
export function Failed({ follow: f, why }: { follow: Follow; why: string }): JSX.Element {
  return (
    <div className="fo-answer">
      <h2>Not read this time</h2>
      <p className="fo-lead">{why}</p>
      <p>
        <button type="button" className="press" disabled={f.busy !== null || f.away} onClick={f.again}>
          Read them again
        </button>
      </p>
    </div>
  );
}

/** The same trader, begun on other days of that time: a column for each, up or down from what they began with. */
export function Starts({ answer: a }: { answer: FollowAnswer }): JSX.Element {
  const [on, set] = useState<number | null>(null),
    made = a.starts.map((one) => sub(one.left, a.money)),
    most = Math.max(1e-9, ...made.map((v) => Math.abs(toPixel(v)))),
    won = a.starts.filter((one) => cmp(one.left, a.money) > 0).length,
    p = on === null ? null : a.starts[on];
  if (!a.starts.length) return <p className="words">Too few days for another beginning.</p>;
  return (
    <div className="fo-starts">
      <p aria-live="polite">
        {p ? (
          <>
            Begun on <b>{shortDay(p.from)}</b>: <b className={`n ${toneOf(made[on!]!)}`}>{dollars(p.left)}</b>
          </>
        ) : (
          <>
            <b>
              {won === 0 ? 'None' : won} of {a.starts.length}
            </b>{' '}
            days would have left you with more than {dollars(a.money)}.
          </>
        )}
      </p>
      <div onPointerLeave={() => set(null)}>
        {a.starts.map((one, i) => (
          <button
            key={one.from}
            type="button"
            className={toneOf(made[i]!)}
            aria-label={`Begun on ${shortDay(one.from)}: ${dollars(one.left)}`}
            onPointerEnter={() => set(i)}
            onFocus={() => set(i)}
            onClick={() => set(i)}
          >
            <s style={{ height: `${Math.max(1.5, (Math.abs(toPixel(made[i]!)) / most) * 50)}%` }} />
          </button>
        ))}
      </div>
      <footer>
        <span>{shortDay(a.starts[0]!.from)}</span>
        <span>{shortDay(a.starts.at(-1)!.from)}</span>
      </footer>
    </div>
  );
}
/** What being later costs, and what was paid. Both ends again. */
export function Costs({ look, answer: a }: { look: FollowLook; answer: FollowAnswer }): JSX.Element {
  const line = (name: string, value: string, tone = '', isYours = false): JSX.Element => (
      <div key={name} className={isYours ? 'on' : ''}>
        <dt>{name}</dt>
        <dd className={`n ${tone}`}>{value}</dd>
      </div>
    ),
    rows: { readonly seconds: number; readonly between: FollowRange }[] = [
      ...a.delays.filter((one) => one.seconds !== look.terms.delaySeconds),
      ...(a.between ? [{ seconds: look.terms.delaySeconds, between: a.between }] : []),
    ].sort((x, y) => x.seconds - y.seconds);
  return (
    <dl className="fo-list">
      {rows.map((one) =>
        line(
          lateWords(one.seconds),
          rangeWords(one.between),
          toneOf(gainOf(one.between, a.money).most) === 'down' ? 'down' : toneOf(gainOf(one.between, a.money).least) === 'up' ? 'up' : '',
          one.seconds === look.terms.delaySeconds,
        ),
      )}
    </dl>
  );
}
export function Paid({ answer: a }: { answer: FollowAnswer }): JSX.Element | null {
  if (!a.paid || !a.orders) return null;
  const all: readonly (readonly [string, string])[] = [
    ['Your orders', count(a.orders.sent)],
    ['Bought and sold in all', dollars(a.orders.dollars)],
    ['The exchange’s fees', dollars(a.paid.exchange)],
    ['INTAFACED’s fees', dollars(a.paid.app)],
    ['Holding cost', dollars(a.paid.funding)],
    ['Their trades too small for you', count(a.orders.tooSmall)],
    ...(a.enough === null ? [] : [['To copy nine of ten', `from ${dollars(a.enough)}`] as const]),
  ];
  return (
    <dl className="fo-list">
      {all.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd className="n">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
export const Lines = ({ of }: { of: readonly string[] }): JSX.Element => (
  <ul className="fo-lines">
    {of.map((one) => (
      <li key={one}>{one}</li>
    ))}
  </ul>
);

/** Whom they looked at, the newest first. What is still being read says how far it is, so whoever comes back finds it. */
export function Looks({ follow: f }: { follow: Follow }): JSX.Element {
  if (f.isVisitor) return <p className="words">Whom you look at stands here, for you alone.</p>;
  if (f.looks.is === 'loading') return <p className="words">Reading your list.</p>;
  if (f.looks.is === 'unknown') return <p className="words">{f.looks.why}</p>;
  if (!f.rows.length) return <p className="words">Nobody yet. Whom you look at stands here, for you alone, and you can delete it.</p>;
  return (
    <ul className="fo-looks">
      {f.rows.map((r) => {
        const { says, tone } = rowWords(r);
        return (
          <li key={r.id}>
            <button type="button" className="item" aria-current={r.id === f.at ? 'true' : undefined} onClick={() => f.open(r.id)}>
              <span className="name">
                <b className="n">{shortOf(r.address)}</b>
                <small>{termsWords(r.terms)}</small>
              </span>
              <span className={`n ${tone}`}>
                {says}
                {r.state === 'reading' ? <i style={{ width: `${Math.max(3, r.percent)}%` }} aria-hidden /> : null}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
export const Quiet = (): JSX.Element => <p className="fo-quiet">{QUIET}</p>;
export type { FollowTerms };
/** A list that scrolls begins at its first line when another trader opens. */
export function useTop(of: string | null): React.RefObject<HTMLElement | null> {
  const top = useRef<HTMLElement>(null);
  useEffect(() => {
    const room = top.current?.closest('.room');
    if (room) room.scrollTop = 0;
  }, [of]);
  return top;
}
