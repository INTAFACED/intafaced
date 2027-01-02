/** One row. The figures at its end live by themselves: a new price redraws one number and never the list. */
import { nearest } from '../../base/cents.ts';
import { dayOf } from '../../base/day';
import { NyMark } from '../../base/day-words';
import { madeInCents } from '../../base/total.ts';
import type { HTMLAttributes, ReactNode, Ref } from 'react';
import type { Row, Thing } from '../../base/command/index.ts';
import { Age } from './core';
import { cmp, sign, round } from '../../base/dec.ts';
import { dollars } from '../../base/dollars.ts';
import * as f from '../../base/format.ts';
import { usePart } from '../../base/use-live.ts';
import type { Dec, Known, Market, MarketId, Plug } from '../../plug.ts';

const PATHS: Record<Thing['is'] | 'search', string> = {
  search: 'M7 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM10 10l3.5 3.5',
  market: 'M2 11l3.5-4 3 2.5L14 4M10.5 4H14v3.5',
  position: 'M3 13V7M8 13V3M13 13V9',
  order: 'M3 4h10M3 8h6M3 12h3',
  trade: 'M8 3a5 5 0 1 0 5 5M8 5v3l2 1.5',
  danger: 'M8 3l5.5 10h-11zM8 7v2.6M8 11.3v.2',
  place: 'M3 3h4v4H3zM9 3h4v4H9zM3 9h4v4H3zM9 9h4v4H9z',
  word: 'M3 12l3-8h1l3 8M4.2 9h4.6M12 7v5',
  look: 'M1.5 8S4 4 8 4s6.5 4 6.5 4-2.5 4-6.5 4-6.5-4-6.5-4zM8 6.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z',
  more: 'M3 8h9M9 5l3 3-3 3',
  step: 'M4 3l7 5-7 5z',
  line: 'M9 2L4 9h4l-1 5 5-7H8z',
};
export const Sign = ({ of }: { of: Thing['is'] | 'search' }) => (
  <svg className="k-sign" viewBox="0 0 16 16" aria-hidden>
    <path d={PATHS[of]} />
  </svg>
);

/** "about −$27": two signs in a row before a figure can't be read. */
const said = (words: string): string => dollars(words).replace(/≈ ?(?=[−$\d])/g, 'about ');
/** An order's size stands there without its coin: "4.25 at 71.25", "price 70.5 · size 4.25". The price beside it is the market's and stays. */
const SIZE = /^[\d.,]+(?= at | · |$)|(?<=\bsize )[\d.,]+/;
/** The answer to "ai size" is "523.11 AI", and not every coin's name reads like a coin. */
const COUNTED = /^[\d.,]+(?= \S+$)/;
/** A limit that is offered stands beside "5% of your account", so the two together say what they have. */
const LIMIT = /(?<=^day limit )[\d.,]+/;
/**
 * Words with one figure in them that is theirs, which only this row can tell (`base/veil.ts`). Without one they are still the child of something: a text
 * that a part returns bare is never said in another language.
 */
function Own({ words, is }: { words: string; is: RegExp }): ReactNode {
  const at = is.exec(words);
  return at ? (
    <>
      {words.slice(0, at.index)}
      <span data-own>{at[0]}</span>
      {words.slice(at.index + at[0].length)}
    </>
  ) : (
    <>{words}</>
  );
}
function titleOf(row: Row): ReactNode {
  const title = row.exact ? row.title : said(row.title);
  if (row.id === 'answer') return <Own words={title} is={COUNTED} />;
  return row.thing.is === 'more' ? <Own words={title} is={LIMIT} /> : title;
}
/** What stands behind the title. A trade's size is theirs whatever its coin is called: "523.11 AI" doesn't read like an amount. */
function noteOf(row: Row): ReactNode {
  const t = row.thing;
  if (t.is === 'position') return <span data-own>{said(row.note)}</span>;
  const draft = t.is === 'line' ? t.said.draft : row.do?.to === 'review' ? row.do.draft : null;
  return t.is === 'order' || draft?.do === 'change order' ? <Own words={said(row.note)} is={SIZE} /> : said(row.note);
}
const KINDS = { room: 'Room', setting: 'Setting', help: 'Help', manual: 'Manual', scan: 'Scan' } as const;
export function RowView({
  row,
  plug,
  props,
  onSoundAlike,
}: {
  row: Row;
  plug: Plug;
  props: HTMLAttributes<HTMLElement> & { ref?: Ref<HTMLDivElement> };
  onSoundAlike?: (line: string) => void;
}) {
  const t = row.thing;
  return (
    <div className="k-row" data-is={t.is} data-gone={row.gone || undefined} {...props}>
      <Sign of={t.is} />
      <span className="k-title" data-tone={row.tone}>
        {titleOf(row)}
      </span>
      {row.soundAlike && onSoundAlike && (
        <button
          type="button"
          className="voiceAlt"
          tabIndex={-1}
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            e.stopPropagation();
            onSoundAlike(row.soundAlike!.line);
          }}
        >
          {dollars(row.soundAlike.label)}
        </button>
      )}
      <span className="k-note">
        {t.is === 'line' ? (
          <LineNote row={row} />
        ) : row.off ? (
          said(`${row.off}${row.note ? ` · ${row.note}` : ''}`)
        ) : row.wait?.when ? null : (
          noteOf(row)
        )}
      </span>
      {row.word && t.is !== 'word' && <kbd className="k-own">{row.word}</kbd>}
      <span className="k-end">{row.gone ? 'gone' : <End row={row} plug={plug} />}</span>
    </div>
  );
}
/** What it understood, or what is missing. A market nobody typed is always said out loud. */
function LineNote({ row }: { row: Row }) {
  const t = row.thing;
  if (t.is !== 'line') return null;
  const from =
    t.from === 'here'
      ? 'current market'
      : t.from === 'only'
        ? 'only open position'
        : t.from === 'slip'
          ? 'Press Enter to correct the spelling'
          : null;
  return (
    <>
      {row.off ? said(row.off) : noteOf(row)}
      {from && <b> · {from}</b>}
    </>
  );
}
function End({ row, plug }: { row: Row; plug: Plug }): ReactNode {
  if (row.off && row.thing.is === 'step') return null;
  const t = row.thing;
  switch (t.is) {
    case 'market':
      return <Price plug={plug} market={t.market} />;
    case 'position':
      return <Profit plug={plug} id={t.position.market} />;
    case 'trade':
      return <Money value={t.trade.result} />;
    case 'danger':
      return null; // its words have the figure
    case 'place':
      return <>{KINDS[t.place.kind]}</>;
    case 'word':
      return <>Saved command</>;
    case 'order':
      return <>Order</>;
    default:
      return null;
  }
}
const tone = (a: Dec): 'up' | 'down' | undefined => (sign(a) > 0 ? 'up' : sign(a) < 0 ? 'down' : undefined);
/** What a trade made. It has no dollar sign here, so it says itself that it is theirs. */
const Money = ({ value }: { value: Dec }) => (
  <span data-own data-tone={tone(nearest(value))}>
    {f.money(value, { plus: true })}
  </span>
);
const has = <T,>(k: Known<T>): k is Extract<Known<T>, { value: T }> => 'value' in k;
function Price({ plug, market }: { plug: Plug; market: Market }) {
  const q = plug.quote(market.id),
    mark = usePart(q, (x) => x.mark),
    quote = q.read(),
    { move: change, closed } = dayOf(has(quote) ? quote.value : null);
  return (
    <>
      <span>{f.show(mark, (p) => (cmp(p, '0') > 0 ? f.price(p, market.priceStep(p)) : null))}</span>
      {mark.is === 'old' ? (
        <Age at={mark.at} />
      ) : (
        <span className="k-change" data-tone={change ? tone(round(change, 4, 'half-up')) : undefined}>
          {change ? f.percent(change) : '—'}
          <NyMark closed={closed} />
        </span>
      )}
    </>
  );
}
function Profit({ plug, id }: { plug: Plug; id: MarketId }) {
  const p = usePart(plug.positions, (all) => {
    const one = all.find((x) => x.market === id);
    return one ? madeInCents(one) : null;
  });
  return p.is === 'old' ? <Age at={p.at} /> : has(p) && p.value !== null ? <Money value={p.value} /> : f.show(p, () => null);
}
