/** Under the open trades on Home and the phone, once one of them is ahead by what it risked: its stop can go to the entry, one press before the review. */
import type { JSX } from 'react';
import { TO_ENTRY, useEntryOffer } from '../../base/stop-to-entry.ts';
import type { Draft } from '../../plug.ts';
import { useKnown, useMarket, usePlug } from './kit.tsx';
import { priced } from './figure.ts';
import { At } from './times.tsx';
import { baseOf } from './trail.ts';

export function ToEntry({ review }: { review(draft: Draft): void }): JSX.Element | null {
  const plug = usePlug(),
    offer = useEntryOffer(plug, useKnown(plug.positions)),
    m = useMarket(offer?.market);
  if (!offer) return null;
  return (
    <div className="together to-entry" role="group" aria-label={`${baseOf(plug, offer.market)}: ${TO_ENTRY}`}>
      <span className="sum">
        <b>
          {baseOf(plug, offer.market)} {TO_ENTRY.toLowerCase()}
        </b>
        {/* Another moment had another price, and no stop was offered there. */}
        <small>
          <At of={() => ['–', 'old']}>{priced(m, offer.at)}, fees included</At>
        </small>
      </span>
      <button type="button" className="press quiet" onClick={offer.leave}>
        Leave it
      </button>
      <button type="button" className="press quiet" onClick={() => review(offer.draft)}>
        Review
      </button>
    </div>
  );
}
