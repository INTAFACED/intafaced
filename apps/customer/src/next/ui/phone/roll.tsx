/** A figure that changes in place: only the digits that are new light up in their own place, a hair from below, or from above when it fell. At any moment it reads as a figure. The cents just change. */
import { memo, useContext, useRef, type JSX } from 'react';
import { usePart } from '../../base/use-live.ts';
import { useCovered } from '../../base/veil.ts';
import type { MarketId } from '../../plug.ts';
import { useMarket, usePlug } from '../columns/kit.tsx';
import { priced } from '../columns/figure.ts';
import { useOnLayout } from '../columns/kept.ts';
import { BehindSheet } from './pool.tsx';

const still = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null,
  worth = (t: string): number => Number(t.replace(/[^\d.]/g, ''));
export const Roll = memo(function Roll({
  text: real,
  price,
}: {
  text: string;
  /** Not anybody's money: it is never covered. */ price?: boolean;
}): JSX.Element {
  const covered = useCovered(real),
    behind = useContext(BehindSheet),
    text = price ? real : covered,
    el = useRef<HTMLSpanElement>(null),
    was = useRef(text),
    [whole = '', cents] = text.split('.');
  useOnLayout([text, behind], () => {
    const [old = ''] = was.current.split('.'),
      before = worth(was.current),
      now = worth(text);
    was.current = text;
    // From another kind of figure, such as a moment of last week, it simply changes.
    if (
      behind ||
      old === whole ||
      still?.matches ||
      document.hidden ||
      !before ||
      !now ||
      Math.abs(now / before - 1) > 0.05 ||
      old.length !== whole.length
    )
      return;
    const all = el.current!.children,
      by = now > before ? '7%' : '-7%';
    for (let i = 0; i < whole.length; i++)
      if (whole[i] !== old[i])
        all[i]?.animate(
          [
            { transform: `translateY(${by})`, opacity: 0.4 },
            { transform: 'none', opacity: 1 },
          ],
          { duration: 160, easing: 'cubic-bezier(.2,.7,.2,1)' },
        );
  });
  return (
    <span className="roll" ref={el} role="img" aria-label={text} data-open={price}>
      {[...whole].map((c, i) => (
        <b key={whole.length - i} aria-hidden>
          {c}
        </b>
      ))}
      {cents === undefined ? null : <i aria-hidden>.{cents}</i>}
    </span>
  );
});
/** The price of the coin a page is about. */
export const RollPrice = memo(function RollPrice({ id }: { id: MarketId }): JSX.Element {
  const m = useMarket(id),
    k = usePart(usePlug().quote(id), (q) => q.mark),
    p = 'value' in k ? k.value : null;
  return <Roll price text={p ? `${m?.quote === 'USDC' ? '$' : ''}${priced(m, p)}` : '…'} />;
});
