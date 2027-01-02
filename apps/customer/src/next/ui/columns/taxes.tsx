/** Every year as a tax form asks for it, each with its file: the same figures on a wide screen's card, on this page and in the answer to "taxes". */
import { DAY_RATE_CURRENCIES } from '@intafaced/contracts/trade-day-rates-procedures';
import { METHODS, missingCost } from '../../base/tax-words.ts';
import { nearest } from '../../base/cents.ts';
import { useState, type JSX } from 'react';
import { add, isZero, sub } from '../../base/dec.ts';
import type { Dec } from '../../plug.ts';
import type { TaxAs, Year } from '../../plug/money.ts';
import { Sign, useKnown, usePlug } from './kit.tsx';
import { Fact, Head, Part, Row, Words } from './pieces.tsx';
import { cash, tone } from './figure.ts';
import { keep } from './paper.tsx';
import { Why } from './state.tsx';
import './taxes.css';

export const YEAR_FILE = 'Download tax report';
export const NO_YEAR = 'No tax reports yet.';
/** Each part of a year as its file rounds to, then the sum. What the roundings leave over has a line of its own: hidden in a part, that one would differ from the file. */
export function yearLines(y: Year): readonly (readonly [string, Dec])[] {
  const parts: readonly (readonly [string, Dec])[] = [
      ['Closed futures trades', nearest(sub(y.closed, y.sold ?? '0'))],
      ...(y.sold ? [['Coins you sold', nearest(y.sold)] as const] : []),
      ['Funding', nearest(y.funding)],
      ['Fees', nearest(y.fees)],
    ],
    whole = nearest(y.booked),
    rest = sub(whole, add('0', ...parts.map(([, v]) => v)));
  return [...parts, ...(isZero(rest) ? [] : [['Rounding', rest] as const]), [y.running ? 'Net result so far' : 'Net result', whole]];
}
/** What isn't in a year, in the words of its file. */
export const yearLacks = (y: Year | undefined): string =>
  y?.blind?.length ? missingCost(y.blind) : 'Open trades and coins you still hold aren’t included.';

const inWords = new Intl.DisplayNames(['en'], { type: 'currency' });
/** What the file of every year is made with. Kept with the person, so the next one is made the same way. */
function MadeWith({ changed }: { changed(): void }): JSX.Element | null {
  const as = usePlug().money?.taxAs,
    now = useKnown(as);
  if (!as || !now) return null;
  const choose = (next: Partial<TaxAs>): void => {
    as.set({ ...now, ...next });
    changed();
  };
  return (
    <>
      <label className="field tax-pick">
        <span>Cost of coins</span>
        <select value={now.method} onChange={(e) => choose({ method: e.target.value as TaxAs['method'] })}>
          {Object.entries(METHODS).map(([k, words]) => (
            <option key={k} value={k}>
              {words}
            </option>
          ))}
        </select>
      </label>
      <label className="field tax-pick">
        <span>Currency</span>
        <select value={now.currency} onChange={(e) => choose({ currency: e.target.value })}>
          {DAY_RATE_CURRENCIES.map((k) => (
            <option key={k} value={k}>
              {k === 'USD' ? 'USD' : `USD and ${k}, ${inWords.of(k)}`}
            </option>
          ))}
        </select>
      </label>
      {now.currency === 'USD' ? null : <Words>At the European Central Bank’s rate of each day.</Words>}
    </>
  );
}

export function Taxes(): JSX.Element {
  const plug = usePlug(),
    all = useKnown(plug.money?.years) ?? [],
    [said, tell] = useState<Readonly<Record<string, string>>>({});
  return (
    <>
      <Head face={<Sign of="dollar" />} name="Tax reports" sub="Annual gains, fees and funding" />
      <div className="body">
        {all.length ? <MadeWith changed={() => tell({})} /> : null}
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
              press={() => {
                const say = (words: string): void => tell((was) => ({ ...was, [y.id]: words }));
                say('Loading…');
                void keep(plug.money!.file({ year: y.id }), say);
              }}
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
