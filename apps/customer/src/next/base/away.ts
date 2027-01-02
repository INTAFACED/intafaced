/**
 * From "You can go" on somebody else looks: our service keeps how the trades stand and sends one notification when that changes. Here it is asked to, and what it
 * can promise is said: nothing where it can't look, or where no device of theirs takes our messages.
 */
import { useEffect, useState } from 'react';
import type { Live, Plug } from '../plug.ts';
import type { Telling } from '../plug/person.ts';
import { still } from './known.ts';
import { useLive } from './use-live.ts';

export interface AwayNow {
  readonly words: string;
  /** Nothing would reach them. */
  readonly warn: boolean;
  /** This device can change that. */
  readonly ask: boolean;
}
const UNREAD: Live<Telling> = still<Telling>({ is: 'loading' });
type Kept = Awaited<ReturnType<NonNullable<Plug['watchAway']>>>;

export function awaySays(kept: Kept, told: Telling | null): AwayNow | null {
  if (kept !== 'watching')
    return { words: 'We can’t watch this account for you, so nothing tells you if this changes.', warn: true, ask: false };
  // Nobody has read it yet, and a promise can wait a moment.
  if (!told) return null;
  const push = told.ways.find((one) => one.way === 'push');
  if (push?.state !== 'on') return { words: 'Notifications are off, so nothing tells you if this changes.', warn: true, ask: true };
  return push.here && !push.others
    ? { words: 'If this changes, you get one notification, on this device only.', warn: false, ask: false }
    : { words: 'If this changes, you get one notification.', warn: false, ask: !push.here };
}

/** `go`: the check has just said yes. Each yes is kept once, and a press of their own ends it (`walk-away.ts` in svc-trade). */
export function useAway(plug: Plug, go: boolean): AwayNow | null {
  const [kept, is] = useState<{ readonly now: Kept } | null>(null),
    told = useLive(plug.person?.telling ?? UNREAD);
  useEffect(() => {
    if (!go || !plug.watchAway) return;
    let here = true;
    void plug.watchAway().then((now) => here && is({ now }));
    return () => void (here = false);
  }, [plug, go]);
  return go && kept ? awaySays(kept.now, 'value' in told ? told.value : null) : null;
}
