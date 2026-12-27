/** One quiet word on a closed trade: the picture as it will be, to copy or to save. */
import { createElement, useEffect, useState } from 'react';
import type { Trade } from '../../../plug';
import { SIZES } from '../../../base/card/sizes.ts';
import { freeMoments, thinLine } from '../../../base/free';
import { usePart } from '../../../base/use-live';
import { later } from '../../columns/later.tsx';
import { base, useDeskEvents, usePlug } from '../core';
import { Window } from '../look';

const Panel = later<{ trade: Trade }>(() => import('./PicturePanel').then((m) => m.PicturePanel));
/** So long the desk stands before anything comes that nobody asked for. */
const REST_AFTER_MS = 1_500;
/** Brings the picture's files once the desk has its account and rests, and at the latest when an order is reviewed: a trade may end with it. */
export function usePictureAhead(): void {
  const p = usePlug(),
    reviewing = !!useDeskEvents()?.asking,
    stands = usePart(p.fills, () => true).is === 'known' && p.mode !== 'watching';
  useEffect(() => {
    if (reviewing) Panel.near();
  }, [reviewing]);
  useEffect(() => {
    if (!stands || thinLine()) return;
    const over = new AbortController(),
      free = freeMoments(over.signal),
      soon = setTimeout(
        () =>
          void free().then(() => {
            if (!over.signal.aborted) Panel.near();
          }),
        REST_AFTER_MS,
      );
    return () => {
      over.abort();
      clearTimeout(soon);
    };
  }, [stands]);
}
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
        onClick={(e) => {
          e.stopPropagation();
          set(true);
        }}
      >
        {short ? 'Picture' : 'Trade picture'}
      </button>
      {open && <PictureWindow trade={trade} close={() => set(false)} />}
    </>
  );
}
/** The window stands from the press on. Until its files are here a second press beside it is only the end of a double one, and doesn't put it away. */
function PictureWindow({ trade, close }: { trade: Trade; close: () => void }) {
  const way = Panel.useWay(true);
  return (
    <Window title="Trade picture" kind="picture" beside={!!way.is} close={close}>
      {way.is ? (
        createElement(way.is, { trade })
      ) : (
        <>
          <div className="pictureBar" style={{ minHeight: 28 }} />
          <div className="pictureStage" data-shape="wide" style={{ aspectRatio: SIZES.wide.join('/') }}>
            {way.failed ? (
              <div className="pending" role="alert">
                The picture didn’t load.
                <button type="button" onClick={way.again}>
                  Try again
                </button>
              </div>
            ) : (
              <span className="muted" role="status">
                Drawing…
              </span>
            )}
          </div>
        </>
      )}
    </Window>
  );
}
