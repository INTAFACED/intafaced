import { useEffect } from 'react';
import { useFresh } from './fresh';
import { usePictureAhead } from './Picture';

/** One soft wave through the row of the position a fill belongs to. */
export function Pulse() {
  const fresh = useFresh();
  usePictureAhead();
  useEffect(() => {
    for (const f of fresh)
      requestAnimationFrame(() => {
        for (const row of document.querySelectorAll<HTMLTableRowElement>('.summit tr[data-market]'))
          if (row.dataset.market === f.market) {
            const ink = getComputedStyle(row).getPropertyValue(f.side === 'buy' ? '--up' : '--down');
            [...row.cells].forEach((cell, i) =>
              cell.animate(
                [
                  { backgroundColor: 'transparent' },
                  { backgroundColor: `color-mix(in srgb, ${ink} 11%, transparent)`, offset: 0.25 },
                  { backgroundColor: 'transparent' },
                ],
                { duration: 700, delay: i * 28, easing: 'cubic-bezier(.2,.7,.2,1)' },
              ),
            );
          }
      });
  }, [fresh]);
  return null;
}
