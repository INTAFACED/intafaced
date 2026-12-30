/** Every year as a tax form asks for it, each with its file: the same figures on a wide screen's card, on this page and in the answer to "taxes". */
import { useState, type JSX } from 'react';
import { round, sub } from '../../base/dec.ts';
import type { Dec } from '../../plug.ts';
import type { Year } from '../../plug/money.ts';
import { withRest } from './cents.ts';
import { Fact, Head, Part, Row, Sign, Words, cash, tone, useKnown, usePlug } from './kit.tsx';
import { keep } from './paper.tsx';
import { Why } from './state.tsx';

export const YEAR_FILE = 'Every trade as a file';
export const NO_YEAR = 'No trade has ended yet.';
/** The parts of a year in whole cents, which come to its sum as it is written under them. */
export function yearLines(y: Year): readonly (readonly [string, Dec])[] {
  const parts: readonly (readonly [string, Dec])[] = [
      ['Trades', sub(y.closed, y.sold ?? '0')],
      ...(y.sold ? [['Coins you sold', y.sold] as const] : []),
      ['Funding', y.funding],
      ['Fees', y.fees],
    ],
    whole = round(y.booked, 2, 'half-up'),
    { lines, rest } = withRest(
      parts.map(([, v]) => v),
      whole,
      y.booked,
    );
  return [
    ...parts.map(([name], i) => [name, lines[i]!] as const),
    ...(rest ? [['Rounding', rest] as const] : []),
    [y.running ? 'So far' : 'Together', whole],
  ];
}
/** What isn't in a year, in the words of its file. */
export const yearLacks = (y: Year | undefined): string =>
  y?.blind?.length
    ? `What you made on the ${y.blind.join(', ')} you sold isn’t in it. Some of it wasn’t bought here, so its cost isn’t known.`
    : 'Coins you kept and trades still open aren’t in it.';

export function Taxes(): JSX.Element {
  const plug = usePlug(),
    all = useKnown(plug.money?.years) ?? [],
    [said, tell] = useState<Readonly<Record<string, string>>>({});
  return (
    <>
      <Head face={<Sign of="line" />} name="For your taxes" sub="What each year made and cost you" />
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
        {all.length ? null : <Why what="Your years" of={[plug.money?.years]} none={NO_YEAR} />}
      </div>
    </>
  );
}
