/** The parts of the sheet: the three answers with the money they are made of, one dated line, and a line that opens. */
import { useState, type JSX, type ReactNode, type Ref } from 'react';
import { dayDate, weekdayShort, yearOf } from '../../../../shared/time.ts';
import { add, isZero, max, min, sub, toPixel } from '../../../base/dec.ts';
import { noBetter, noLess } from '../../../base/cents.ts';
import { useCovered } from '../../../base/veil.ts';
import type { Dec } from '../../../plug.ts';
import type { DueBill } from '../../../plug/payday.ts';
import { cash } from '../../columns/figure.ts';
import { figureOf, type Money, type Told } from './first.ts';
import { ReviewMoney } from './report.tsx';

function Big({ of }: { of: Told }): JSX.Element {
  const text = useCovered(figureOf(of));
  if (of.sum === null) return <b className={of.figure ? 'pd-big' : 'pd-big says'}>{of.words}</b>;
  const [whole, cents] = text.split('.');
  return (
    <b className="pd-big">
      {whole}
      {cents ? <i>.{cents}</i> : null}
    </b>
  );
}
const Some = ({ n, up }: { n: Dec; up?: boolean }): JSX.Element => <>{useCovered(cash((up ? noLess : noBetter)(n)))}</>;

export function Three({ of }: { of: readonly (readonly [name: string, told: Told])[] }): JSX.Element {
  return (
    <dl className="pd-three">
      {of.map(([name, told]) => (
        <div key={name}>
          <dt>{told.name ?? name}</dt>
          <dd>
            <Big of={told} />
            <span>{told.under.map((x, i) => (typeof x === 'string' ? x : <Some key={i} n={x.of} />))}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}
/**
 * Spending as one line: what lies there for each bill, what another one still needs of it, what this week's payday would add, what is missing, and what
 * is free. Each part says its name to whoever points at it. Not drawn where a part of it isn't known.
 */
export function Spread({ of, bills }: { of: Money; bills: readonly DueBill[] | undefined }): JSX.Element | null {
  const [near, point] = useState<number | null>(null),
    { inHand, fromPayday } = of;
  if (inHand == null || !bills || bills.some((b) => b.stage === 'checking' || b.stage === 'cancelling')) return null;
  const held = bills.filter((b) => b.stage === 'reserved'),
    waits = bills.filter((b) => b.stage === 'waiting');
  if (!held.length && !waits.length) return null;
  const need = add('0', ...waits.map((b) => b.amount)),
    gap = max('0', sub(need, inHand)),
    comes = isZero(gap) ? '0' : (fromPayday ?? '0'),
    who = waits.length === 1 ? waits[0]!.name : 'the other bills',
    parts = [
      ...held.map((b) => ({ is: 'held', name: b.name + ', set aside', n: b.amount })),
      { is: 'waits', name: 'Free, needed for ' + who, n: min(need, inHand) },
      { is: 'comes', name: 'From this week’s payday, for ' + who, n: min(gap, comes) },
      { is: 'short', name: 'Missing', n: max('0', sub(gap, comes)) },
      { is: 'later', name: 'Left of this week’s payday', n: max('0', sub(comes, gap)) },
      { is: 'free', name: 'Free', n: max('0', sub(inHand, need)) },
    ].filter((x) => !isZero(x.n));
  const on = near === null ? undefined : parts[near];
  return (
    <div className="pd-spread" aria-hidden="true" onPointerLeave={() => point(null)}>
      {parts.map((x, i) => (
        <i
          key={i}
          className={i === near ? x.is + ' near' : x.is}
          style={{ flexGrow: toPixel(x.n) }}
          onPointerEnter={() => point(i)}
          onPointerDown={() => point(i)}
        />
      ))}
      {on ? (
        <span>
          {on.name} <Some n={on.n} up={on.is === 'short'} />
        </span>
      ) : null}
    </div>
  );
}
/** The year stands there only where its day alone could mean another one. */
const far = (at: string | number): boolean => Math.abs(new Date(at).getTime() - Date.now()) > 300 * 86_400_000;
/** When, what, how much, and what can be done about it. */
export function Row({
  at,
  when,
  name,
  amount,
  act,
  children,
  lit,
  brief,
}: {
  at?: string | number | undefined;
  when?: ReactNode;
  name: string;
  amount?: Dec | undefined;
  act?: ReactNode;
  children?: ReactNode;
  lit?: boolean;
  /** In cents, where the whole of it is signed later. */
  brief?: boolean;
}): JSX.Element {
  return (
    <div className={lit ? 'pd-row lit' : 'pd-row'}>
      <div className="pd-when">
        {at === undefined ? (
          when
        ) : (
          <>
            <b>{dayDate(at).replace(/ \d{4}$/, '')}</b>
            <small>{far(at) ? yearOf(at) : weekdayShort(at)}</small>
          </>
        )}
      </div>
      <div className="pd-what">
        <b>{name}</b>
        {children}
      </div>
      {amount === undefined ? null : (
        <div className="pd-much">
          {brief ? (
            <strong>
              <Some n={amount} />
            </strong>
          ) : (
            <ReviewMoney n={amount} />
          )}
        </div>
      )}
      {act ? <div className="pd-act">{act}</div> : null}
    </div>
  );
}
/** A line that opens, with what it is about on the left. */
export function Opens({
  name,
  under,
  mark,
  children,
  box,
  className,
}: {
  name: string;
  under?: ReactNode;
  mark?: ReactNode;
  children: ReactNode;
  box?: Ref<HTMLDetailsElement>;
  className?: string;
}): JSX.Element {
  return (
    <details ref={box} className={className ? `pd-opens ${className}` : 'pd-opens'}>
      <summary>
        <span className="pd-when">{mark}</span>
        <span className="pd-what">
          <b>{name}</b>
          {under ? <small>{under}</small> : null}
        </span>
      </summary>
      <div className="pd-in">{children}</div>
    </details>
  );
}
