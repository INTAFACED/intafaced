/** Every month as a bank writes it: with what it began, what came and went, and with what it ends. The same lines on the laptop's card, in the phone's Money and on the page that Search opens. */
import { useState, type JSX } from 'react';
import { isZero } from '../../base/dec.ts';
import type { Dec } from '../../plug.ts';
import type { Statement } from '../../plug/money.ts';
import { Sign, useKnown, usePlug } from './kit.tsx';
import { Head, Row, Words } from './pieces.tsx';
import { cash, tone } from './figure.ts';
import { everywhere } from './locale.ts';
import { keep } from './paper.tsx';
import { Why } from './state.tsx';
import './months.css';
import './taxes.css';

export const NO_MONTH = 'Your first statement starts with your first deposit.';
export const MONTH_FILE = 'Export as a file';
export interface Step {
  name: string;
  v: Dec;
  /** Where its bar begins and how long it is, in percent. Every bar stands where the one above it ended. */ from: number;
  wide: number;
}
/** What stands between the beginning and the end of a month. `low`: only the lines in which something happened. */
export function stepsOf(s: Statement, low = false): readonly Step[] {
  const lines: readonly (readonly [string, Dec])[] = [
    ['Came in', s.in],
    ['Went out', s.out],
    ['Your trades', s.trading],
    ['Your coins', s.coins],
    ...(s.savings ? [['Your savings', s.savings] as const] : []),
    ['Funding', s.funding],
    ['Fees', s.fees],
    ...(s.apart ? [['Other transfers', s.apart] as const] : []),
    ...(s.rounding ? [['Rounding', s.rounding] as const] : []),
    ...(s.corrected ? [['Correction', s.corrected] as const] : []),
    ...(s.unlisted ? [['Not listed yet', s.unlisted] as const] : []),
  ];
  // Only for drawing: where each step begins and ends.
  let at = Number(s.start);
  const steps = lines
      .filter(([, v]) => !low || !isZero(v))
      .map(([name, v]) => {
        const a = at;
        at += Number(v);
        return { name, v, a, z: at };
      }),
    lo = Math.min(Number(s.start), ...steps.flatMap((x) => [x.a, x.z])),
    hi = Math.max(Number(s.start), ...steps.flatMap((x) => [x.a, x.z])),
    pad = (hi - lo) * 0.04 || 1,
    X = (v: number): number => ((v - lo + pad) / (hi - lo + 2 * pad)) * 100;
  return steps.map(({ name, v, a, z }) => ({ name, v, from: Math.min(X(a), X(z)), wide: Math.max(0.6, Math.abs(X(z) - X(a))) }));
}
/** One line under the other, as tall as they are: the page scrolls, and no line gives way to another. */
export function MonthLines({ s, low = false }: { s: Statement; low?: boolean }): JSX.Element {
  return (
    <>
      <dl className="month-lines">
        <div className="month-end">
          <dt>
            Opening balance
            <small>{everywhere(s.from)}</small>
          </dt>
          <dd>{cash(s.start)}</dd>
        </div>
        {stepsOf(s, low).map((x) => (
          <div key={x.name} className={tone(x.v)}>
            <dt>{x.name}</dt>
            <i aria-hidden>{isZero(x.v) ? null : <b style={{ insetInlineStart: `${x.from}%`, width: `${x.wide}%` }} />}</i>
            <dd>{isZero(x.v) ? '–' : cash(x.v, true)}</dd>
          </div>
        ))}
        <div className="month-end">
          <dt>
            {s.running ? 'You have now' : 'It ended with'}
            {s.running ? null : <small>{everywhere(s.to)}</small>}
          </dt>
          <dd>{cash(s.end)}</dd>
        </div>
      </dl>
      {s.note ? <Words>{s.note}</Words> : null}
    </>
  );
}
/** The page of all months: one at a time, each with its file. */
export function MonthsPage(): JSX.Element {
  const plug = usePlug(),
    all = useKnown(plug.money?.statements),
    [id, pick] = useState<string | null>(null),
    [said, tell] = useState(''),
    s = all?.find((x) => x.id === id) ?? all?.[0];
  return (
    <>
      <Head face={<Sign of="between" />} name="Month by month" sub={s?.name} />
      <div className="body">
        {s && all && all.length > 1 ? (
          <label className="field tax-pick">
            <span>Which month</span>
            <select
              value={s.id}
              onChange={(e) => {
                pick(e.target.value);
                tell('');
              }}
            >
              {all.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {s ? (
          <>
            <MonthLines s={s} />
            <Row
              id={`file:${s.id}`}
              press={() => {
                tell('Loading…');
                void keep(plug.money!.file({ statement: s.id }), tell);
              }}
              face={<Sign of="in" />}
              name={<span aria-live="polite">{said || MONTH_FILE}</span>}
            />
          </>
        ) : (
          <Why what="Your months" of={[plug.money?.statements]} none={NO_MONTH} />
        )}
      </div>
    </>
  );
}
