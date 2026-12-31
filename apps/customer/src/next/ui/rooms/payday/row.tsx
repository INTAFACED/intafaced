/** The parts of the sheet: the three answers with the money they are made of, one dated line, and a line that opens. */
import type { JSX, ReactNode, Ref } from 'react';
import { dayDate, weekdayShort, yearOf } from '../../../../shared/time.ts';
import { add, round, toPixel } from '../../../base/dec.ts';
import { useCovered } from '../../../base/veil.ts';
import type { Dec } from '../../../plug.ts';
import type { DueBill } from '../../../plug/payday.ts';
import { cash } from '../../columns/kit.tsx';
import type { Told } from './first.ts';
import { ReviewMoney } from './report.tsx';

/** What is there to the cent below, what is missing to the cent above. */
export const figureOf = ({ sum, missing }: Told): string => (sum === null ? '' : cash(round(sum, 2, missing ? 'ceil' : 'floor')));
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
const Some = ({ n }: { n: Dec }): JSX.Element => <>{useCovered(cash(n))}</>;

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
/** Spending as one line: what lies there for each bill, what another one still needs of it, what is missing, and what is free. Not drawn where a part of it isn't known. */
export function Spread({ free, bills }: { free: Dec | null | undefined; bills: readonly DueBill[] | undefined }): JSX.Element | null {
  if (free == null || !bills || bills.some((b) => b.stage === 'checking' || b.stage === 'cancelling')) return null;
  const held = bills.filter((b) => b.stage === 'reserved'),
    waits = bills.filter((b) => b.stage === 'waiting');
  if (!held.length && !waits.length) return null;
  const need = toPixel(add('0', ...waits.map((b) => b.amount))),
    there = toPixel(free),
    parts: readonly (readonly [string, number])[] = [
      ...held.map((b) => ['held', toPixel(b.amount)] as const),
      ['waits', Math.min(need, there)],
      ['short', Math.max(0, need - there)],
      ['', Math.max(0, there - need)],
    ];
  return (
    <div className="pd-spread" aria-hidden="true">
      {parts.map(([is, wide], i) => (wide > 0 ? <i key={i} className={is} style={{ flexGrow: wide }} /> : null))}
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
}: {
  at?: string | number | undefined;
  when?: ReactNode;
  name: string;
  amount?: Dec | undefined;
  act?: ReactNode;
  children?: ReactNode;
  lit?: boolean;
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
          <ReviewMoney n={amount} />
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
