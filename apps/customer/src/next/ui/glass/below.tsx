/** The trades that a scrolling list has no room for: how many, which, and what they come to. The figure over the list counts them too. */
import { madeInCents } from '../../base/total.ts';
import { useMemo, useRef, useState, type JSX } from 'react';
import { add } from '../../base/dec.ts';
import type { MarketId, Position } from '../../plug.ts';
import { At } from '../columns/times.tsx';
import { useKnown, usePlug } from '../columns/kit.tsx';
import { cash, tone } from '../columns/figure.ts';
import { baseOf } from '../columns/trail.ts';
import { useOnLayout } from '../columns/kept.ts';
import { useScenario } from '../first/scenario.tsx';
import { useReading } from '../first/reading.tsx';

/** So much of a row may be hidden and its words are still whole. */
const EDGE = 3;

/** Which rows lie wholly in what is seen, from their places in the list. Null: all of them, also without the line that would say it. */
export function outOf(
  rows: readonly { readonly top: number; readonly foot: number }[],
  seen: { readonly from: number; readonly to: number },
  line: number,
): { readonly below: boolean; readonly hidden: readonly number[] } | null {
  if (!rows.length || rows.at(-1)!.foot <= seen.to - seen.from + line + EDGE) return null;
  const which = (hides: (r: { top: number; foot: number }) => boolean) => rows.flatMap((r, i) => (hides(r) ? [i] : [])),
    below = which((r) => r.foot > seen.to + EDGE);
  return below.length ? { below: true, hidden: below } : { below: false, hidden: which((r) => r.top < seen.from - EDGE) };
}

/** Stands right after the list. `rows`: whose row is whose, in the order of the list. */
export function Below({ rows }: { rows: readonly MarketId[] }): JSX.Element {
  const plug = usePlug(),
    reading = useReading(),
    scenario = useScenario(),
    self = useRef<HTMLDivElement>(null),
    [out, set] = useState(''),
    all = useKnown(plug.positions);
  useOnLayout([rows.join()], () => {
    const list = self.current?.previousElementSibling;
    if (!(list instanceof HTMLElement)) return;
    const look = (): void => {
      const own = [...list.children].slice(0, rows.length).filter((x) => x instanceof HTMLElement),
        start = own[0]?.offsetTop ?? 0,
        places = own.map((x) => ({ top: x.offsetTop - start, foot: x.offsetTop - start + x.offsetHeight })),
        now = outOf(places, { from: list.scrollTop, to: list.scrollTop + list.clientHeight }, self.current?.offsetHeight ?? 0);
      // Where the last whole row ends: the fade under it begins there (glass.css).
      list.style.setProperty('--whole', `${(places[(now?.below ? now.hidden[0]! : places.length) - 1]?.foot ?? 0) - list.scrollTop}px`);
      set(now ? `${now.below ? 'below' : 'above'} ${now.hidden.map((i) => rows[i]).join(' ')}` : '');
    };
    look();
    const sizes = new ResizeObserver(look);
    sizes.observe(list);
    list.addEventListener('scroll', look, { passive: true });
    return () => {
      sizes.disconnect();
      list.removeEventListener('scroll', look);
    };
  });
  const [where, ...ids] = out.split(' '),
    of = useMemo(() => new Map((all ?? []).map((p): [string, Position] => [p.market, p])), [all]),
    hidden = ids.flatMap((id) => of.get(id) ?? []),
    made = hidden.map(madeInCents).reduce((a, b) => add(a, b), '0');
  return (
    <div ref={self} className="below">
      {hidden.length ? (
        <button
          type="button"
          onClick={() => {
            const list = self.current?.previousElementSibling;
            list?.scrollTo({ top: where === 'below' ? list.scrollHeight : 0 });
          }}
        >
          <b>
            {hidden.length} more {where}
          </b>
          <span>{hidden.map((p) => baseOf(plug, p.market)).join(', ')}</span>
          {reading?.project || scenario ? null : (
            <At of={() => ['']}>
              <em className={tone(made)}>{cash(made, true)}</em>
            </At>
          )}
        </button>
      ) : null}
    </div>
  );
}
