/** What others have to type to pay this person. It stands where money between people does: whoever doesn't know their own name can tell it to nobody. */
import type { JSX } from 'react';
import { useKnown, usePlug } from '../columns/kit.tsx';
import type { Page } from '../columns/trail.ts';

/** A name nobody chose: everybody begins with one. */
const GIVEN = /^trader_[0-9a-f]{6,}$/;
/** Nothing while it isn't read. */
export function MyName({
  className,
  go,
  quiet = false,
}: {
  className: string;
  go(to: Page): void;
  /** The name stands beside it already: only what can be done about it is said. */ quiet?: boolean;
}): JSX.Element | null {
  const me = useKnown(usePlug().person?.me);
  if (!me) return null;
  const press: readonly [string, Page] | null = !me.findable
    ? ['Change that', { k: 'account' }]
    : me.handleChanges !== 0 && GIVEN.test(me.handle)
      ? ['Choose a name', { k: 'account', act: { do: 'change handle' } }]
      : null;
  if (quiet && !press) return null;
  return (
    <p className={`${className} pay-me`}>
      {quiet ? 'This name was given to you.' : me.findable ? `You are @${me.handle}` : 'Nobody finds you by your name now'}
      {press ? (
        <button type="button" onClick={() => go(press[1])}>
          {press[0]}
        </button>
      ) : null}
    </p>
  );
}
