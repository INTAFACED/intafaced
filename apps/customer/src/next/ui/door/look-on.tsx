/**
 * Under the ways to sign in, for whoever has no account and wants none yet: the way back to the trades they were looking at, with what is still open there.
 * Whoever has looked at none is lent an account. Nobody ends at a closed door.
 */
import { useEffect, useMemo, useState, type JSX } from 'react';
import { offeredOf } from '../../base/first-look.ts';
import { still } from '../../base/known.ts';
import { bringTheirs, readingAs, recordedOn, THEIRS } from '../../base/recorded.ts';
import { useLive } from '../../base/use-live.ts';
import type { Live, Plug } from '../../plug.ts';
import type { Book, CopyNow } from '../../plug/copy.ts';
import type { ReplayFrom, ReplayHeld } from '../../plug/replay.ts';
import type { Visit } from '../../base/house.ts';
import { cash } from '../columns/kit.tsx';
import { known } from '../columns/trail.ts';
import { lostInThem, theTrades } from '../replay/receipt.ts';

const NOTHING: Live<CopyNow> = still<CopyNow>({ is: 'known', value: { at: 'none' }, at: 0 }),
  NONE: Live<readonly Book[]> = still<readonly Book[]>({ is: 'unknown', why: '' }),
  UNHELD: Live<ReplayHeld> = still<ReplayHeld>({ is: 'unknown', why: '' });

export interface Onward {
  readonly plug: Plug;
  go(to: Visit): void;
  /** No desk is there to go on at. */ readonly phone: boolean;
}
export function LookOn({ plug, go, phone }: Onward): JSX.Element | null {
  const { copy, replay } = plug,
    now = known(useLive(copy?.now ?? NOTHING)),
    found = now?.at === 'read' && now.visiting ? now.found : null,
    book = offeredOf(known(useLive(copy?.books ?? NONE)) ?? undefined),
    [address, lent] = [found?.address ?? null, found?.book ?? null],
    from = useMemo<ReplayFrom | null>(() => (address ? { address } : lent ? { book: lent } : null), [address, lent]);
  const [held, look] = useState(UNHELD);
  // It was looked for as soon as the account stood on a page, so this only takes over what is there.
  useEffect(() => look((from && !phone && recordedOn() && replay?.ahead?.(from).held) || UNHELD), [from, replay, phone]);
  const of = known(useLive(held)),
    lost = lostInThem(of);
  if (!found && !book) return null;
  const take = (): void => {
    if (!found) {
      void copy!.read({ book: book!.id });
      return go({ room: 'home' });
    }
    if (!lost || !from) return go({ room: 'home' });
    void replay!
      .fromAddress(from)
      .catch(() => null)
      .then((it) => {
        if (!it?.ok || !it.value.ok) return go({ room: 'home' });
        bringTheirs(replay!, it.value.scenario, readingAs(found.at, found.address ?? found.book));
        go({ room: 'desk', part: THEIRS });
      });
  };
  return (
    <button type="button" className="dr-on" onClick={take}>
      <span>
        {!found ? (
          'Look at real trades first, without an account'
        ) : (
          <>
            Go on with {found.address ? 'the account you read' : 'the account you looked at'}
            {lost && of ? (
              <small>
                {theTrades(of, 'Its')} lost <b className="down">{cash(lost)}</b> in ten minutes
              </small>
            ) : null}
          </>
        )}
      </span>
      <i aria-hidden>↗</i>
    </button>
  );
}
