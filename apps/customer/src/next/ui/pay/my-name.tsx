/** What others have to type to pay this person. It stands where money between people does: whoever doesn't know their own name can tell it to nobody. */
import { useState, type JSX } from 'react';
import { useKnown, usePlug } from '../columns/kit.tsx';
import type { Me } from '../../plug/person.ts';
import type { Page } from '../columns/trail.ts';

/** A name nobody chose: everybody begins with one. */
const GIVEN = /^trader_[0-9a-f]{6,}$/;
export const CHOOSE = { k: 'account', act: { do: 'change handle', id: 'first' } } as const satisfies Page;
/** The same for somebody who opens a till: it asks for the shop's name. */
export const CHOOSE_SHOP = { k: 'account', act: { do: 'change handle', id: 'shop' } } as const satisfies Page;
/** Nobody can say it to anybody, and they may still choose their own. */
export const isGiven = (me: Pick<Me, 'handle' | 'handleChanges'>): boolean => me.handleChanges !== 0 && GIVEN.test(me.handle);
/** Nothing while it isn't read. */
export function MyName({ className, go }: { className: string; go(to: Page): void }): JSX.Element | null {
  const { person } = usePlug(),
    me = useKnown(person?.me),
    [asks, ask] = useState(false);
  if (!me) return null;
  /** It is off until they say so. Where it can't be switched here, their account says why. */
  const letThem = (): void => {
    ask(true);
    void person!.do({ do: 'be findable', on: true }).then((a) => {
      ask(false);
      if (a.result !== 'done') go({ k: 'account' });
    });
  };
  const press: readonly [string, () => void] | null = !me.findable
    ? ['Let others find me', letThem]
    : isGiven(me)
      ? ['Choose a name', () => go(CHOOSE)]
      : null;
  return (
    <p className={`${className} pay-me`}>
      {me.findable ? `You are @${me.handle}` : `Others can’t find @${me.handle} yet`}
      {press ? (
        <button type="button" aria-disabled={asks || undefined} onClick={() => (asks ? undefined : press[1]())}>
          {press[0]}
        </button>
      ) : null}
    </p>
  );
}
