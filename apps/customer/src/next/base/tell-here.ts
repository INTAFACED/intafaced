/**
 * Whether somebody hears of an alert with the app closed, in the words of whoever promises it, and the moments at which they are asked for a way to it. The
 * question itself comes with files of its own (`ui/alerts/TellHere.tsx`); this is what the pages need of it from the start.
 */
import type { Live, Plug } from '../plug.ts';
import type { Telling } from '../plug/person.ts';
import { still } from './known.ts';
import { useLive } from './use-live.ts';

/** `danger`: they put off the sentence about a trade without a stop. `home`: they opened the app from the home screen it asked for.
 * `protected`: at their protected money, where a warning is the whole protection. `leave`: they walk away from their trades. */
export type Moment = 'alert' | 'trade' | 'wait' | 'danger' | 'home' | 'protected' | 'leave';

const hears = new Set<(moment: Moment) => void>();
const shown = new Set<() => void>();
let places = 0;
export const tellHere = {
  /** Something happened that no list shows. */
  ask: (moment: Moment): void => hears.forEach((hear) => hear(moment)),
  hear(f: (moment: Moment) => void): () => void {
    hears.add(f);
    return () => void hears.delete(f);
  },
  /** The question stands where the alert was set, so nobody asks it a second time beside it. What it returns ends that. */
  stands(): () => void {
    places += 1;
    shown.forEach((hear) => hear());
    return () => void (places -= 1);
  },
  isAsked: (): boolean => places > 0,
  /** From now on it stands somewhere. */
  onStands(f: () => void): () => void {
    shown.add(f);
    return () => void shown.delete(f);
  },
};

/** Their own chat with our bot gets every alert that rings. */
export const inTheirChat = (told: Telling | null): boolean => !!told?.ways.some((one) => one.way === 'telegram' && one.state === 'on');
/** An alert that rings gets to them outside the app. What nobody could read promises nothing. */
export const reachesClosed = (told: Telling | null): boolean =>
  inTheirChat(told) || !!told?.about.some((one) => one.id === 'price_alerts' && one.on.some((way) => way !== 'app'));
const toldNow = (live: Live<Telling> | undefined): Telling | null => {
  const now = live?.read();
  return now && 'value' in now ? now.value : null;
};
export const PRICE_ALERT = 'Set price alert';
export const SAVE_ALERT = 'Save alert';
export const ALERT_SET = 'Alert set';
export const ALERT_SAVING = 'Saving alert. Not active yet.';
export const alertCondition = (name: string, way: 'up' | 'down', price: string): string =>
  `${name} ${way === 'up' ? 'rises' : 'falls'} to ${price}`;
const WHILE_OPEN = '. Notifications only while the app is open';
/** The end of a sentence that promises an alert: nothing where it reaches them with the app closed too. */
export const whileOpen = (plug: Pick<Plug, 'person'>): string => (reachesClosed(toldNow(plug.person?.telling)) ? '' : WHILE_OPEN);
const UNREAD: Live<Telling> = still<Telling>({ is: 'loading' });
/** The same on a page, which changes with it. */
export function useWhileOpen(plug: Pick<Plug, 'person'>): string {
  const now = useLive(plug.person?.telling ?? UNREAD);
  return reachesClosed('value' in now ? now.value : null) ? '' : WHILE_OPEN;
}
