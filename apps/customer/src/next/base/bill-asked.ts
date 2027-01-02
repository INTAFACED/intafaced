/** A bill somebody told Search about, on its way to the form under Safe money. Nothing is saved before they press it there. */
import type { Dec, Plug } from '../plug.ts';
import { borrowedNow } from './borrowed.ts';
import { oneLineOn } from './one-line.ts';

export interface BillAsked {
  readonly name?: string;
  readonly amount?: Dec;
  /** In how many days it is due. Empty: a day was said that the form can't take, so it asks for it. */
  readonly days?: string;
}

/** Pay yourself keeps their bills, and Money keeps only reminders. */
export const billsInPayday = (plug: Plug, weekly: boolean | undefined): boolean =>
  Boolean(plug.mode === 'practice' && plug.editPayday && (plug.readPayHistory || plug.payFills) && weekly);

/** Whether Money has that form for them now: it is for whoever is signed in, on their own account. */
export function notesBills(plug: Plug): boolean {
  const who = plug.who.read(),
    plan = plug.payPlan?.read();
  if (!plug.bills || !('value' in who) || who.value.as !== 'person' || plug.replayAt !== undefined || borrowedNow(plug)) return false;
  return !billsInPayday(plug, plan?.is === 'known' ? plan.value.weekly : undefined) || (oneLineOn() && Boolean(plug.safeMoney));
}

/** The form takes it once, and then it is forgotten here. Nobody who signs in later in this tab finds it: it counts only for the moment it was pressed in. */
const COUNTS_MS = 20_000;
let asked: { readonly bill: BillAsked; readonly at: number } | null = null;
const watchers = new Set<() => void>();
const put = (next: typeof asked): void => {
  asked = next;
  for (const tell of watchers) tell();
};
export const billAsked = {
  read: (): typeof asked => asked,
  watch: (tell: () => void): (() => void) => (watchers.add(tell), () => void watchers.delete(tell)),
  set: (bill: BillAsked): void => put({ bill, at: Date.now() }),
  take(): BillAsked | null {
    const one = asked;
    if (one) put(null);
    return one && Date.now() - one.at < COUNTS_MS ? one.bill : null;
  },
};
