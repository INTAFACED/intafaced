/**
 * Under the trades of an account that was only read, while its question doesn't stand on the chart: the one line that leads on from here. Whoever
 * looked elsewhere finds the way back in it.
 */
import { useMemo } from 'react';
import { coverOf } from '../../../base/cover';
import { dateTime } from '../../replay/format';
import { useFeed, usePlug, useShell, val } from '../core';
import { firstTrade, isBare, useTheirs } from './theirs';

export function Onward() {
  const p = usePlug(),
    theirs = useTheirs(),
    { go, market } = useShell(),
    list = val(useFeed(p.positions)),
    bare = useMemo(() => {
      const r = list?.length ? firstTrade(p) : undefined;
      return r && isBare(r) ? r : null;
    }, [p, list]);
  if (!theirs || theirs.open || !list || (!bare && !theirs.began)) return null;
  const { began } = theirs;
  return (
    <button
      type="button"
      className="costly"
      onClick={() => {
        // The question stands on the chart of a trade it is about.
        if (bare && !list.some((x) => x.market === market && isBare(x))) go('desk', bare.market);
        theirs.show(true);
      }}
    >
      <span>
        {bare ? (
          <>
            <b>
              {bare.market.replace(/^[^:]*:/, '').replace(/-PERP$/, '')} {bare.side}{' '}
              {coverOf(bare).is === 'none' ? 'has no stop' : 'isn’t covered by a stop'}.
            </b>{' '}
            What would one change?
          </>
        ) : (
          <>
            <b>Its worst ten minutes: {dateTime(began!)}.</b> What would you have done?
          </>
        )}
      </span>
      <i aria-hidden>↗</i>
    </button>
  );
}
