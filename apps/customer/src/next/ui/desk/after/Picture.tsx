/** One quiet word on a closed trade. What it opens is `PicturePanel.tsx`. */
import { useState } from 'react';
import type { Trade } from '../../../plug';
import { later } from '../../columns/later.tsx';
import { base, usePlug } from '../core';

const Panel = later<{ trade: Trade; close: () => void }>(
  () => import('./PicturePanel').then((m) => m.PicturePanel),
  (p) => p.close,
);
/** Somebody else's account that is only watched makes no pictures. */
export function Picture({ trade, short }: { trade: Trade; /** In a row that is that trade already. */ short?: boolean }) {
  const p = usePlug(),
    [open, set] = useState(false);
  if (p.mode === 'watching') return null;
  return (
    <>
      <button
        type="button"
        className="pictureWord"
        aria-label={(short ? 'Picture' : 'Trade picture') + ', ' + base(trade.market) + ' ' + trade.side}
        onPointerEnter={Panel.near}
        onFocus={Panel.near}
        onClick={(e) => {
          e.stopPropagation();
          set(true);
        }}
      >
        {short ? 'Picture' : 'Trade picture'}
      </button>
      {open && <Panel trade={trade} close={() => set(false)} />}
    </>
  );
}
