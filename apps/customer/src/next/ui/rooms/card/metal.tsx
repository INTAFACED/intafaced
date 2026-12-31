import { useEffect, useState } from 'react';
import type { CardPart, Metal, PocketCard } from '../../../plug/rooms/card.ts';
import { Mark } from '../../columns/mark.tsx';
export const names = { dragon: 'Dragon · Black steel', tiger: 'Tiger · Titanium', wolf: 'Wolf · Brushed steel' };
export function metal(id: string | null): Metal {
  return id === 'tiger' || id === 'wolf' ? id : 'dragon';
}
export function Finish({ engine, design, card }: { engine: CardPart; design: Metal; card?: PocketCard | undefined }) {
  const [image, set] = useState<string | null>(null);
  useEffect(() => {
    let open = true;
    void engine
      .finish(design)
      .then((value) => {
        if (open) set(value);
      })
      .catch(() => {});
    return () => {
      open = false;
    };
  }, [engine, design]);
  return (
    <div className={'pc-metal pc-' + design} aria-label={names[design]}>
      {image ? (
        <img src={image} alt="" onError={() => set(null)} />
      ) : (
        <div className="pc-etch">
          <Mark />
          <span>INTAFACED</span>
        </div>
      )}
      {card ? (
        <div className="pc-tail">
          {card.status === 'frozen' ? 'Frozen · ' : card.status === 'closed' ? 'Closed · ' : ''}•••• {card.panTail}
        </div>
      ) : null}
    </div>
  );
}
