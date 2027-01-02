/** The pieces of the room that the desktop and the phone share: the field, the wait, the answer, and what stands beside it. */
import { useEffect, useId, useRef, useState, type CSSProperties, type JSX } from 'react';
import { sub, toPixel } from '../../base/dec.ts';
import { NOT_YET } from '../../base/known.ts';
import { useLive, useNow } from '../../base/use-live.ts';
import type { FollowCopies } from '../../plug/follow-copy.ts';
import { useOnLayout } from '../columns/kept.ts';
import { known } from '../columns/trail.ts';
import { useSize } from '../columns/kit.tsx';
import { useNumber } from '../columns/number.ts';
import { WhichNumber } from '../columns/which-number.tsx';
import type {
  FollowAnswer,
  FollowCannot,
  FollowDrawn,
  FollowExample,
  FollowLook,
  FollowPart,
  FollowSoFar,
  FollowState,
} from '../../plug/follow.ts';
import { moneyWrong, type Follow } from './state.ts';
import {
  AHEAD,
  aheadOf,
  allDrawnWords,
  apartWords,
  atTheirsWords,
  laterWords,
  rangeWords,
  cannotWords,
  certainWords,
  clockOf,
  count,
  costs,
  dollars,
  DRAWN,
  ELSEWHERE,
  drawnWords,
  elsewhereWords,
  endedWords,
  headOf,
  heldWords,
  knownOf,
  lastWords,
  lateWords,
  many,
  OVER,
  partWords,
  percent,
  QUIET,
  WHERE,
  QUIET_FOLLOWS,
  reasonsOf,
  rowTerms,
  rowWords,
  shortDay,
  shortOf,
  spanWords,
  termsWords,
  theirsWords,
  toldWords,
  toneIn,
  tookWords,
  usedUp,
  isGreen,
  isLuck,
  startRests,
  startsWords,
  verdictWords,
  waitsWords,
  wayOf,
  type Fact,
} from './words.ts';
import { Way } from './way.tsx';

const DAYS = [30, 90, 180] as const;
const DELAYS = [0, 10, 60, 300] as const;
const STOPS = ['0.1', '0.25'] as const;

/** One line: whom, with how much, for how long and how late. Every part of it is a part of the question. */
export function Ask({ follow: f, phone = false }: { follow: Follow; phone?: boolean }): JSX.Element {
  const id = useId(),
    [open, unfold] = useState(false),
    { terms: t } = f,
    money = useNumber(t.money, f.type, { counts: 'dollars' });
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
          placeholder={phone ? 'Paste an address: 0x…' : 'Paste a trader’s public address: 0x…'}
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
      <button type="submit" className="press" disabled={f.away || f.busy !== null || !f.asks}>
        {f.busy === 'ask' ? 'Loading…' : f.isVisitor ? 'Sign in to view' : 'View results'}
      </button>
      {phone ? (
        <button type="button" className="fo-more" aria-expanded={open} aria-controls={`${id}t`} onClick={() => unfold(!open)}>
          <span>With {termsWords(t)}</span>
          <b>{open ? 'Done' : 'Change'}</b>
        </button>
      ) : null}
      <div className="fo-terms" id={`${id}t`} hidden={phone && !open}>
        <span className={`fo-money${moneyWrong(t.money) ? ' wrong' : ''}`}>
          <label htmlFor={`${id}m`}>Amount</label>
          <u>$</u>
          <input
            id={`${id}m`}
            inputMode="decimal"
            autoComplete="off"
            value={money.value}
            aria-invalid={moneyWrong(t.money)}
            style={{ width: `${Math.max(2, money.value.length) + 0.6}ch` }}
            onChange={money.onChange}
            onBlur={money.left}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || f.text.trim()) return;
              e.preventDefault();
              f.set({});
            }}
            onFocus={(e) => e.target.select()}
          />
        </span>
        <WhichNumber value={t.money} pick={f.type} unit="$" />
        <Picks label="Lookback period" of={DAYS} on={t.days} says={(n) => `${n} days`} pick={(days) => f.set({ days })} />
        <Picks
          label="Execution delay"
          of={DELAYS}
          on={t.delaySeconds}
          says={(n) => (n === 0 ? 'At once' : n < 60 ? `${n} s later` : `${n / 60} min later`)}
          pick={(delaySeconds) => f.set({ delaySeconds })}
        />
        <span className="picks" role="group" aria-label="Copy settings">
          <button
            type="button"
            aria-pressed={t.atStart === 'join'}
            onClick={() => f.set({ atStart: t.atStart === 'join' ? 'leave' : 'join' })}
          >
            Include open positions
          </button>
          <button
            type="button"
            aria-pressed={t.size === 'theirs'}
            // With a stop they follow with their own money alone, so the two don't go together.
            onClick={() => f.set(t.size === 'theirs' ? { size: 'careful' } : { size: 'theirs', stop: null })}
          >
            Match relative size
          </button>
        </span>
        <span className="picks" role="group" aria-label="Stop loss per order">
          {STOPS.map((one) => (
            <button
              key={one}
              type="button"
              aria-pressed={t.stop === one}
              onClick={() => f.set(t.stop === one ? { stop: null } : { stop: one, size: 'careful' })}
            >
              Stop loss {percent(one)} away
            </button>
          ))}
        </span>
      </div>
      {f.no || f.away ? (
        <p className="fo-no" role="alert">
          {f.no ?? 'Trader data can’t be read right now. Previous results are still visible.'}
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
  holder: 'Profitable trader, profitable copy',
  scalper: 'Profitable trader, losing copy',
  machine: 'Too fast to copy',
};
const SHORT: Readonly<Record<FollowExample, string>> = {
  holder: 'Copy gains',
  scalper: 'Copy loses',
  machine: 'Can’t be copied',
};
/** So many of them stand right under the field of a phone. */
const AT_ONCE = 3;
/**
 * Somebody who knows no trader yet: on the phone the first real ones of the lot and three made-up ones to play with, elsewhere where an address stands. It
 * recommends nobody.
 */
export function NoAddress({
  follow: f,
  picks = false,
  drawn = null,
  comes = false,
  toAll,
}: {
  follow: Follow;
  picks?: boolean;
  drawn?: FollowDrawn | null;
  /** They are being read: their room is kept, so that the result under them stays where it is. */ comes?: boolean;
  toAll?: () => void;
}): JSX.Element | null {
  if (!f.example) return null;
  return (
    <div className="fo-where">
      <p>{drawn || comes ? WHERE : `${WHERE} ${ELSEWHERE}`}</p>
      {!drawn && comes ? <div className="fo-comes" aria-hidden /> : null}
      {drawn ? (
        <>
          <p>{DRAWN}:</p>
          <DrawnRows follow={f} of={drawn} most={AT_ONCE} />
          <button type="button" className="press quiet" onClick={toAll}>
            All {drawn.of} and sampling method
          </button>
        </>
      ) : null}
      {picks ? (
        <>
          <p>Or try a fictional trader:</p>
          <span className="picks" role="group" aria-label="Fictional traders">
            {(Object.keys(SHORT) as FollowExample[]).map((one) => (
              <button key={one} type="button" aria-pressed={f.example === one} aria-label={EXAMPLE[one]} onClick={() => f.show(one)}>
                {SHORT[one]}
              </button>
            ))}
          </span>
        </>
      ) : null}
    </div>
  );
}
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

/** Whom they look at, and over which days. */
export function Whose({ follow: f, look }: { follow: Follow; look: FollowLook }): JSX.Element {
  const answer = look.state.is === 'ready' ? look.state.answer : null;
  return (
    <p className="fo-who">
      {f.example ? (
        <b>Fictional trader</b>
      ) : (
        <b className="n" title={look.address}>
          {shortOf(look.address)}
        </b>
      )}
      <span>
        {termsWords(look.terms)}
        {answer ? `, ${spanWords(answer)}` : ''}
      </span>
    </p>
  );
}
/** What can be done with a look. None of it is an order. */
export function Acts({ follow: f, look }: { follow: Follow; look: FollowLook }): JSX.Element | null {
  const [sure, ask] = useState(false),
    answer = look.state.is === 'ready' ? look.state.answer : null;
  if (f.example) return null;
  if (look.isDrawn)
    return (
      <div className="fo-acts">
        {answer ? <Copy answer={answer} /> : null}
        <button type="button" className="press quiet" disabled={f.busy !== null || f.away} onClick={() => f.goOn(look.address)}>
          View trader
        </button>
      </div>
    );
  return (
    <div className="fo-acts">
      {sure ? (
        <>
          <em>Delete this trader and all loaded data?</em>
          <button type="button" className="press quiet down" disabled={f.busy !== null} onClick={() => void f.forget()}>
            Delete
          </button>
          <button type="button" className="press quiet" onClick={() => ask(false)}>
            Keep
          </button>
        </>
      ) : (
        <>
          {answer ? <Copy answer={answer} /> : null}
          {answer ? (
            <button type="button" className="press quiet" disabled={f.busy !== null || f.away} onClick={f.again}>
              Read again
            </button>
          ) : null}
          <button type="button" className="press quiet" onClick={() => ask(true)}>
            Delete
          </button>
        </>
      )}
    </div>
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

/** Where they do trade, each of them one press away. */
function Elsewhere({ follow: f, of }: { follow: Follow; of: FollowAnswer['elsewhere'] }): JSX.Element {
  const now = useNow(60_000);
  return (
    <ul className="fo-else">
      {of.map(({ address, lastTradeAt }) => (
        <li key={address}>
          <button type="button" className="fo-try" disabled={f.busy !== null || f.away} onClick={() => f.goOn(address)}>
            View <span className="n">{shortOf(address)}</span>
          </button>{' '}
          <span>last trade {lastWords(lastTradeAt, now)}</span>
        </li>
      ))}
    </ul>
  );
}
/** Both ends in one size, and directly under them why their result and yours are apart. */
export function Answer({ follow: f, look, answer: a }: { follow: Follow; look: FollowLook; answer: FollowAnswer }): JSX.Element {
  const head = headOf(a),
    why = reasonsOf(a, look.terms),
    beside = [head.isWhole ? '' : atTheirsWords(a), laterWords(a)].filter(Boolean).join(' '),
    /** A reason they can change is one press away from being tried. */ tries =
      f.example || !why
        ? []
        : [
            ...(look.terms.atStart === 'leave' && why.all.some((one) => one.step === 'start')
              ? [{ says: 'Include open positions', set: { atStart: 'join' } as const }]
              : []),
            ...(look.terms.size === 'careful' && why.all.some((one) => one.step === 'limits')
              ? [{ says: 'Remove these limits', set: { size: 'theirs', stop: null } as const }]
              : []),
          ];
  if (a.verdict === 'cannot' || !a.between) {
    const [reason, next] = a.elsewhere.length > 0 ? elsewhereWords(a) : cannotWords(a.cannot);
    return (
      <div className="fo-answer cannot">
        <h2>
          <b>{head.lit}</b>
          {head.ends === '.' ? '.' : ` ${head.ends}`}
        </h2>
        <p className="fo-lead">{reason}</p>
        <p>{next}</p>
        {a.elsewhere.length > 0 ? <Elsewhere follow={f} of={a.elsewhere} /> : null}
      </div>
    );
  }
  return (
    <div className="fo-answer">
      <h2 className={head.isWhole ? 'fo-whole' : undefined}>
        {head.begins} <b className={`n ${head.tone}`}>{head.lit}</b>
        {head.isWhole ? `. ${head.ends}` : null}
      </h2>
      <p className="fo-lead">
        {isLuck(a) ? null : (
          <>
            {head.isWhole ? (
              <>
                {lateWords(look.terms.delaySeconds)} it is{' '}
                <b className="n">
                  {rangeWords(a.between)} ({partWords(a.between, a.money)})
                </b>
                .
              </>
            ) : (
              <>
                That is <b className="n">{partWords(a.between, a.money)}</b>.
              </>
            )}{' '}
          </>
        )}
        {verdictWords(a)} {endedWords(a)}
        {a.few && !isLuck(a) && a.orders ? ` Based on only ${many(a.orders.closed, 'closed trade')}, so it may be luck.` : ''}
      </p>
      {beside ? <p>{beside}</p> : null}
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
        {tries.map((one) => (
          <button key={one.says} type="button" className="fo-try" disabled={f.busy !== null || f.away} onClick={() => f.set(one.set)}>
            {one.says}
          </button>
        ))}
      </p>
      <small>{apartWords(look.terms, a)}</small>
    </div>
  );
}
/** What stands against the gain, in the size of a figure that counts. */
export function Facts({ of }: { of: readonly Fact[] }): JSX.Element {
  return (
    <dl className="fo-facts">
      {of.map((one) => (
        <div key={one.name} className={one.heed ? 'heed' : ''}>
          <dt>{one.name}</dt>
          <dd className="n">{one.value}</dd>
          <dd>{one.more}</dd>
        </div>
      ))}
    </dl>
  );
}
/** Nobody can say more: what is known all the same, and what would have come off it. */
export function Anyway({ of, why }: { of: FollowSoFar; why: FollowCannot | null }): JSX.Element | null {
  const all = knownOf(of, why, useNow(60_000));
  return all.length ? <Facts of={all} /> : null;
}
export const Bridge = ({ look, answer }: { look: FollowLook; answer: FollowAnswer }): JSX.Element => (
  <Way rows={wayOf(answer, look.terms)} label="Return breakdown" />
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
    sums = s.at === 'result',
    trades = s.at === 'trades' || s.at === 'waits';
  return (
    <div className="fo-answer reading">
      <h2>
        {s.at === 'waits' && s.before > 0
          ? 'In the queue'
          : trades
            ? 'Loading trades'
            : sums
              ? 'Calculating your result'
              : 'Loading historical prices'}
      </h2>
      <p className="fo-lead" role="status">
        {tookWords(went, s)}You can leave this page. The result will be here.
      </p>
      <i className="fo-bar" role="progressbar" aria-label="Progress" aria-valuenow={s.percent} aria-valuemin={0} aria-valuemax={100}>
        <s style={{ width: `${Math.max(2, s.percent)}%` }} />
      </i>
      <ol className="fo-steps">
        {step(
          'Their trades',
          trades ? 'now' : 'done',
          s.at === 'waits'
            ? waitsWords(s.before)
            : s.soFar
              ? `${many(s.soFar.trades, 'trade')}${trades ? ', loading funding' : ''}`
              : many(look.terms.days, 'day'),
        )}
        {step(
          'Historical prices',
          trades ? 'next' : sums ? 'done' : 'now',
          s.at === 'prices' ? 'Market by market' : `Estimated costs ${lateWords(look.terms.delaySeconds).toLowerCase()}`,
        )}
        {step('Your result', sums ? 'now' : 'next', 'After costs, worst to best case')}
        <li className="fo-clock n" aria-label="Progress and elapsed time">
          <b>{s.percent}%</b> {clockOf(went)}
        </li>
      </ol>
      {s.soFar ? (
        <p className="fo-certain">
          <b>Known so far:</b> {certainWords(s.soFar, now)} Your result comes next.
        </p>
      ) : null}
    </div>
  );
}
export function Ahead({ look }: { look: FollowLook }): JSX.Element {
  return (
    <dl className="fo-ahead" aria-label={AHEAD}>
      {aheadOf(look.terms).map((one) => (
        <div key={one.step}>
          <dt>{one.name}</dt>
          <dd>{one.why}</dd>
        </div>
      ))}
    </dl>
  );
}
export function Failed({ follow: f, why }: { follow: Follow; why: string }): JSX.Element {
  return (
    <div className="fo-answer">
      <h2>Couldn’t load</h2>
      <p className="fo-lead">{why}</p>
      <p>
        <button type="button" className="press" disabled={f.busy !== null || f.away} onClick={f.again}>
          Try again
        </button>
      </p>
    </div>
  );
}

/** The same trader, begun on other days of that time: a column for each, up or down from what they began with. */
export function Starts({ answer: a }: { answer: FollowAnswer }): JSX.Element {
  const [on, set] = useState<number | null>(null),
    made = a.starts.map((one) => sub(one.left, a.money)),
    drawn = made.map(toPixel),
    up = Math.max(0, ...drawn),
    span = up - Math.min(0, ...drawn) || 1,
    /** Where nothing gained and nothing lost lies, from the top. */ zero = (up / span) * 100,
    [lit, rest] = startsWords(a),
    /** A colour only where it is sure. */ tones = a.starts.map((one, i) => toneIn(a, made[i]!, one.gain)),
    p = on === null ? null : a.starts[on];
  if (!a.starts.length) return <p className="words">Too few days to compare start dates.</p>;
  return (
    <div className="fo-starts">
      <p aria-live="polite">
        {p ? (
          <>
            Started <b>{shortDay(p.from)}</b>: likely <b className={`n ${tones[on!]}`}>{dollars(p.left)}</b>, at worst{' '}
            <b className="n">{dollars(p.least)}</b>
            {startRests(a, p)}
          </>
        ) : (
          <>
            <b>{lit}</b> {rest}
          </>
        )}
      </p>
      <div onPointerLeave={() => set(null)} style={{ '--zero': `${zero}%` } as CSSProperties}>
        {a.starts.map((one, i) => (
          <button
            key={one.from}
            type="button"
            className={`${drawn[i]! > 0 ? 'rise' : ''} ${tones[i]}`}
            aria-label={`Begun on ${shortDay(one.from)}: likely ${dollars(one.left)}, at worst ${dollars(one.least)}${startRests(a, one)}`}
            onPointerEnter={() => set(i)}
            onFocus={() => set(i)}
            onClick={() => set(i)}
          >
            <s style={{ height: `max(1.5px, ${(Math.abs(drawn[i]!) / span) * 100}%)` }} />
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
/** What being later costs, each at its worst: one figure for each, and never the better one. */
export function Costs({ look, answer: a }: { look: FollowLook; answer: FollowAnswer }): JSX.Element {
  const mine = look.terms.delaySeconds,
    rows = [
      ...a.delays.filter((one) => one.seconds !== mine),
      ...(a.between ? [{ seconds: mine, between: a.between, gain: isGreen(a) }] : []),
    ].sort((x, y) => x.seconds - y.seconds);
  return (
    <dl className="fo-list">
      {rows.map(({ seconds, between, gain }) => (
        <div key={seconds} className={seconds === mine ? 'on' : ''}>
          <dt>{lateWords(seconds)}</dt>
          <dd className={`n ${toneIn(a, sub(between.least, a.money), gain)}`}>{dollars(between.least)}</dd>
        </div>
      ))}
    </dl>
  );
}
export function Paid({ answer: a }: { answer: FollowAnswer }): JSX.Element | null {
  if (!a.paid || !a.orders) return null;
  const all: readonly (readonly [string, string])[] = [
    ['Paid to the exchange', costs(a.paid.exchange)],
    ['Paid to INTAFACED', costs(a.paid.app)],
    heldWords(a.paid.funding, !a.unsure.includes('funding')),
    ['Your orders', count(a.orders.sent)],
    ['Total volume', dollars(a.orders.dollars)],
    ['Trades below your minimum', count(a.orders.tooSmall)],
    ...(a.orders.stopped === undefined ? [] : [['Closed by stop loss', count(a.orders.stopped)] as const]),
    ...(a.enough === null ? [] : [['Amount to copy 9 in 10 trades', `from ${dollars(a.enough)}`] as const]),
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

/** What `Fit` keeps free for its last line. */
const REST = 32;
/** As many sentences as fit, each of them whole, and the number of the others: a sentence cut in half can say the opposite. */
export function Fit({ of }: { of: readonly string[] }): JSX.Element {
  const [box, { w, h }] = useSize<HTMLDivElement>('before paint'),
    [fits, setFits] = useState(of.length),
    [all, setAll] = useState(false);
  useOnLayout([w, h, of, all], () => {
    const rows = [...(box.current?.querySelectorAll('li') ?? [])],
      ends = rows.map((one) => one.offsetTop + one.offsetHeight);
    if (!h || (ends.at(-1) ?? 0) <= h) return setFits(rows.length);
    setFits(ends.filter((end) => end <= h - REST).length);
  });
  const rest = of.length - fits;
  return (
    <div className={`fo-fit${all ? ' list' : ''}`} ref={box}>
      <ul className="fo-lines">
        {of.map((one, i) => (
          <li key={one} className={!all && i >= fits ? 'off' : undefined}>
            {one}
          </li>
        ))}
      </ul>
      {rest > 0 && !all ? (
        <button type="button" className="fo-rest" onClick={() => setAll(true)}>
          {rest} more
        </button>
      ) : null}
    </div>
  );
}

/** Whom they looked at, the newest first. What is still being read says how far it is, so whoever comes back finds it. */
export function Looks({ follow: f, copies }: { follow: Follow; copies: FollowCopies | undefined }): JSX.Element {
  const on = new Set(
    (known(useLive(copies?.all ?? NOT_YET)) ?? []).flatMap((one) => (one.state === 'running' ? [one.address.toLowerCase()] : [])),
  );
  if (f.isVisitor) return <p className="words">Traders you view appear here. Only you can see them.</p>;
  if (f.looks.is === 'loading') return <p className="words">Loading recent traders…</p>;
  if (f.looks.is === 'unknown') return <p className="words">{f.looks.why}</p>;
  if (!f.rows.length) return <p className="words">No recent traders. Only you can see and clear this history.</p>;
  return (
    <ul className="fo-looks">
      {f.rows.map((r) => {
        const { says, tone } = rowWords(r);
        return (
          <li key={r.id}>
            <button type="button" className="item" aria-current={r.id === f.at ? 'true' : undefined} onClick={() => f.open(r.id)}>
              <span className="name">
                <b className="n">{shortOf(r.address)}</b>
                <small>
                  {on.has(r.address.toLowerCase()) ? <b>Copying. </b> : null}
                  {rowTerms(r.terms)}
                </small>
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
/** Nothing here follows anybody, as long as nobody can begin a copy and none of theirs exists. */
export function Quiet({ copies }: { copies: FollowCopies | undefined }): JSX.Element {
  const may = known(useLive(copies?.may ?? NOT_YET)),
    all = known(useLive(copies?.all ?? NOT_YET));
  return <p className="fo-quiet">{may || all?.length ? QUIET_FOLLOWS : QUIET}</p>;
}
/** So many lines stand there at first, and one press shows the rest. */
const FIRST_DRAWN = 12;
/** A press opens the answer about one, or reads it for them where there is none yet. */
function DrawnRows({ follow: f, of, most }: { follow: Follow; of: FollowDrawn; most?: number }): JSX.Element {
  const read = new Map(of.rows.map((one) => [one.address, one]));
  return (
    <ul className="fo-looks">
      {of.lot.slice(0, most).map((address) => {
        const one = read.get(address),
          { says, more, tone } = drawnWords(one);
        return (
          <li key={address}>
            <button
              type="button"
              className="item"
              aria-current={one && one.id === f.at ? 'true' : undefined}
              disabled={!one && (f.busy !== null || f.away)}
              onClick={() => (one ? f.open(one.id) : f.goOn(address))}
            >
              <b className="n">{shortOf(address)}</b>
              <span className={`fo-both ${tone}`}>
                <span className="n">{says}</span>
                <span>{more}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
/** Real traders that nobody picked. Nothing is followed from here. */
export function Drawn({ follow: f, of }: { follow: Follow; of: FollowDrawn }): JSX.Element {
  const [all, show] = useState(false),
    days = of.rows.map(({ readAt }) => readAt),
    [first, last] = days.length ? [Math.min(...days), Math.max(...days)].map(shortDay) : [];
  return (
    <>
      {allDrawnWords(of).map((one) => (
        <p key={one} className="words">
          {one}
        </p>
      ))}
      {first ? <h3>$1,000 at the traders’ own prices, a best case. Updated {first === last ? first : `${first} to ${last}`}</h3> : null}
      <DrawnRows follow={f} of={of} most={all ? undefined : FIRST_DRAWN} />
      {!all && of.lot.length > FIRST_DRAWN ? (
        <button type="button" className="press quiet" onClick={() => show(true)}>
          Show all {of.lot.length}
        </button>
      ) : null}
    </>
  );
}
/** Null: this app doesn't know them, and then nothing speaks of them. */
export function useDrawn(part: FollowPart): FollowDrawn | null {
  const drawn = known(useLive(part.drawn ?? NOT_YET));
  return drawn?.lot.length ? drawn : null;
}
/** A list that scrolls begins at its first line when another trader opens. */
export function useTop(of: string | null): React.RefObject<HTMLElement | null> {
  const top = useRef<HTMLElement>(null);
  useEffect(() => {
    const room = top.current?.closest('.room');
    if (room) room.scrollTop = 0;
  }, [of]);
  return top;
}
