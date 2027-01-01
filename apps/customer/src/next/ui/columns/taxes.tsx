/** Every year as a tax form asks for it, each with its file: the same figures on a wide screen's card, on this page and in the answer to "taxes". */
import { useState, type JSX } from 'react';
import { add, isZero, round, sub } from '../../base/dec.ts';
import type { Dec } from '../../plug.ts';
import type { Year } from '../../plug/money.ts';
import { Fact, Head, Part, Row, Sign, Words, cash, tone, useKnown, usePlug } from './kit.tsx';
import { keep } from './paper.tsx';
import { Why } from './state.tsx';

export const YEAR_FILE = 'Download all trades';
export const NO_YEAR = 'No closed trades yet.';
/** Each part of a year as its file rounds to, then the sum. What the roundings leave over has a line of its own: hidden in a part, that one would differ from the file. */
export function yearLines(y: Year): readonly (readonly [string, Dec])[] {
  const cents = (v: Dec): Dec => round(v, 2, 'half-up'),
    parts: readonly (readonly [string, Dec])[] = [
      ['Closed trades', cents(sub(y.closed, y.sold ?? '0'))],
      ...(y.sold ? [['Coins you sold', cents(y.sold)] as const] : []),
      ['Funding', cents(y.funding)],
      ['Fees', cents(y.fees)],
    ],
    whole = cents(y.booked),
    rest = sub(whole, add('0', ...parts.map(([, v]) => v)));
  return [...parts, ...(isZero(rest) ? [] : [['Rounding', rest] as const]), [y.running ? 'Net result so far' : 'Net result', whole]];
}
/** What isn't in a year, in the words of its file. */
export const yearLacks = (y: Year | undefined): string =>
  y?.blind?.length
    ? `Not included: gains or losses on the ${y.blind.join(', ')} you sold. Some of it wasn’t bought here, so its cost isn’t known.`
    : 'Open trades and coins you still hold aren’t included.';

export function Taxes(): JSX.Element {
  const plug = usePlug(),
    all = useKnown(plug.money?.years) ?? [],
    [said, tell] = useState<Readonly<Record<string, string>>>({});
  return (
    <>
      <Head face={<Sign of="dollar" />} name="Tax reports" sub="Annual gains, fees and funding" />
      <div className="body">
        {all.map((y) => (
          <section key={y.id} aria-label={y.id}>
            <Part name={y.id} />
            {yearLines(y).map(([name, v]) => (
              <Fact key={name} name={name}>
                <span className={tone(v)}>{cash(v, true)}</span>
              </Fact>
            ))}
            <Row
              id={`file:${y.id}`}
              press={() => void keep(plug.money!.file({ year: y.id }), (words) => tell((was) => ({ ...was, [y.id]: words })))}
              face={<Sign of="in" />}
              name={<span aria-live="polite">{said[y.id] ?? YEAR_FILE}</span>}
            />
            <Words>{yearLacks(y)}</Words>
          </section>
        ))}
        {all.length ? null : <Why what="Your tax reports" of={[plug.money?.years]} none={NO_YEAR} />}
      </div>
    </>
  );
}
