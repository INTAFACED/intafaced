/**
 * Under the trades of an account that was only read, while its question doesn't stand on the chart: the line that leads on from here, to
 * its stop and to its worst ten minutes. Whoever looked elsewhere finds the way back in it.
 */
import { useMemo } from 'react';
import { coverOf } from '../../../base/cover';
import { dateTime } from '../../replay/format';
import { costOfHolding } from '../../replay/receipt';
import { cash, useFeed, usePlug, useShell, val } from '../core';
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
  const { began, held, turn, turns, fault } = theirs,
    cost = costOfHolding(held);
  return (
    <div className="onward">
      {bare && (
        <button
          type="button"
          onClick={() => {
            // The question stands on the chart of a trade it is about.
            if (!list.some((x) => x.market === market && isBare(x))) go('desk', bare.market);
            theirs.show(true);
          }}
        >
          <span>
            <b>
              {bare.market.replace(/^[^:]*:/, '').replace(/-PERP$/, '')} {bare.side}{' '}
              {coverOf(bare).is === 'none' ? 'has no stop' : 'isn’t covered by a stop'}.
            </b>{' '}
            What would one change?
          </span>
          <i aria-hidden>↗</i>
        </button>
      )}
      {began && (
        <button type="button" disabled={turns} onClick={turn}>
          <span role={fault ? 'alert' : undefined}>
            {fault || (
              <>
                {cost ? (
                  <b>
                    Ten minutes of holding on: <span className="neg">{cash(cost, true)}</span>
                  </b>
                ) : (
                  <b>Its worst ten minutes: {dateTime(began)}.</b>
                )}{' '}
                {turns ? 'Opening…' : cost ? `${dateTime(began)}. Would you have?` : 'What would you have done?'}
              </>
            )}
          </span>
          <i aria-hidden>↗</i>
        </button>
      )}
    </div>
  );
}
