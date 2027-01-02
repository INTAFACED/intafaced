/** What may leave a place, as a person reads it: now, when it was last read, or not known. What nobody said is never a zero, and an old figure no promise. */
import { byNameIn, type ByName } from '../../base/by-name.ts';
import { useFrozen } from '../../base/frozen.ts';
import { NOT_YET, still } from '../../base/known.ts';
import { placeShares } from '../../base/total.ts';
import { add, cmp, sub } from '../../base/dec.ts';
import { useLive, usePart } from '../../base/use-live.ts';
import type { Dec, Known, Plug } from '../../plug.ts';
import type { Elsewhere, Gap, Place } from '../../plug/money.ts';
import type { PayNow } from '../../plug/pay.ts';
import { useKnown, usePlug } from './kit.tsx';
import { hadWords, useUnread } from './state.tsx';

/** A read that comes a little late is still of now. */
const LATE_MS = 60_000;
export const NOT_SAID = 'Not known';
/** An amount nobody says: it is still being worked out, or it can't be known now. */
export const notSaid = (p: Pick<Place, 'limit'> | undefined): string => (p?.limit === 'checking' ? 'Checking…' : NOT_SAID);
export const EARNS_HERE = 'Dollars that wait can earn here';
/** Savings with nothing in them are the way in to them. */
export const isWayIn = (p: Pick<Place, 'where' | 'read' | 'value'>): boolean =>
  p.where === 'savings' && p.read !== 'unknown' && cmp(p.value, '0') === 0;
/** Where trading money lies and who may take it out, whole. Any other place: who keeps it. Empty: nobody said it. */
export const heldAt = (p: Pick<Place, 'where' | 'keptBy' | 'yours'>): string =>
  p.where !== 'trading'
    ? p.keptBy
    : [p.keptBy && `In your account at ${p.keptBy}`, p.yours && 'Only you can take it out'].filter(Boolean).join('. ');
/** The same on a narrow line. */
export const heldShort = (p: Pick<Place, 'where' | 'keptBy' | 'yours'>): string => p.keptBy || heldAt(p);
/** What the exchange lets go, where nobody can tell what the open trades can spare. */
export const LIMIT = 'Exchange limit';
/** `amount` null: nobody says it. `now`: it can leave this moment. */
export function leavesOf(
  p: Pick<Place, 'where' | 'read' | 'at' | 'stuck' | 'mayLeave' | 'limit'>,
  gaps: readonly Pick<Gap, 'id' | 'where' | 'amount'>[],
): { label: string; amount: Dec | null; now: boolean } {
  if (p.read === 'unknown' || p.limit === 'checking' || p.stuck.some((s) => s.why === 'check'))
    return { label: 'Can leave now', amount: null, now: false };
  const silent = gaps.some((g) => g.where === p.where && g.amount === null && /^(trading|spending)$|^wallet-/.test(g.id));
  return p.read === 'old' && (silent || Date.now() - p.at >= LATE_MS)
    ? { label: hadWords(p.at, 'Could leave'), amount: p.mayLeave, now: false }
    : { label: p.limit === 'exchange' ? LIMIT : 'Can leave now', amount: p.mayLeave, now: true };
}
/**
 * The free part of a place beside its other parts, so that together they come to the sum above. What may leave is rounded down, because nobody is promised a
 * cent that isn't there, and what a place is worth to the nearest one: where nothing is held back that cent lay in no part. Only for looking at, and what may leave
 * is said beside it: a form takes `mayLeave`. It is mostly one cent and never more than three (`Place`): any more is no rounding.
 */
export function freePart(p: Pick<Place, 'value' | 'mayLeave' | 'stuck' | 'read'>): Dec {
  if (p.read === 'unknown' || cmp(p.mayLeave, '0') <= 0) return p.mayLeave;
  const rest = sub(p.value, add('0', ...p.stuck.map((s) => s.amount))),
    over = sub(rest, p.mayLeave);
  return cmp(over, '0') > 0 && cmp(over, '0.03') <= 0 ? rest : p.mayLeave;
}
/** What holds a part of a place back, by the name it has on every screen. */
const HELD: Partial<Record<Place['stuck'][number]['why'], string>> = {
  coins: 'Coins in trading',
  positions: 'Margin in use',
  orders: 'Behind your orders',
  check: 'Not known if it can',
};
/** Null: a place of which nothing can leave is one part, under its own name. What the person set aside or paid says itself what it is for. */
export const heldName = (p: Pick<Place, 'mayLeave'>, { why, words }: Pick<Place['stuck'][number], 'why' | 'words'>): string | null =>
  why === 'bills' || why === 'card' || why === 'loan' || why === 'lent' ? words : (HELD[why] ?? (Number(p.mayLeave) ? 'Kept back' : null));
/** What of the wallet can be paid by name although nothing there pays the network. Null: nothing waits for that alone, or people can't be paid here now. */
export function useByName(p: Place | undefined): ByName | null {
  const pay = usePlug().pay,
    here = useKnown(pay?.here),
    now = useLive<PayNow>(pay?.now ?? NOT_YET);
  return p && here ? byNameIn(p, now) : null;
}
/**
 * What holds so much back from everybody else: their limit for 24 hours, or that they stopped payments, in the words Pay says it in. Between their own places
 * it moves all the same, so a figure over it says that and not that it can leave. Null: nothing does.
 */
export function keptFrom(pay: Known<PayNow> | undefined, amount: Dec | null): NonNullable<PayNow['keeps']> | null {
  const keeps = pay && 'value' in pay ? pay.value.keeps : undefined;
  return keeps && amount !== null && cmp(keeps.left, amount) < 0 ? keeps : null;
}
const usePayNow = (plug: Plug): Known<PayNow> => useLive<PayNow>(plug.pay?.now ?? NOT_YET);
/** The same for all places together. Null: nobody has said it yet. `kept`: it can move between their own places, and only so much of it can go to others. */
export function useAllLeaves(): { label: string; amount: Dec; now: boolean; kept?: NonNullable<PayNow['keeps']> } | null {
  const plug = usePlug(),
    all = plug.money?.mayLeave,
    frozen = useFrozen(plug),
    amount = useKnown(all),
    silent = useUnread().length > 0,
    pay = usePayNow(plug),
    byName = useByName(useKnown(plug.money?.places)?.find((p) => p.where === 'wallet' && !p.aside)),
    told = all?.read();
  if (amount === null || !told) return null;
  if (frozen) return { label: 'Can leave once your account is open', amount, now: false };
  const kept = keptFrom(pay, add(amount, byName?.amount ?? '0'));
  return told.is === 'old' && (silent || Date.now() - told.at >= LATE_MS)
    ? { label: hadWords(told.at, 'Could leave'), amount, now: false }
    : kept
      ? { label: 'Can move between your own places', amount, now: true, kept }
      : { label: 'Can leave now', amount, now: true };
}
/** The same for a card, or null while its place isn't there yet. */
export function useLeaves(p: Place | undefined): ReturnType<typeof leavesOf> | null {
  const plug = usePlug(),
    gaps = useKnown(plug.money?.gaps) ?? [],
    pay = usePayNow(plug),
    frozen = useFrozen(plug);
  if (!p) return null;
  const may = leavesOf(p, gaps);
  // Their own freeze holds all of it, however fresh the figure is.
  if (frozen && may.now) return { ...may, label: 'Could leave', now: false };
  return may.now && may.label !== LIMIT && !p.aside && keptFrom(pay, may.amount) ? { ...may, label: 'Can move now' } : may;
}

/** Who is given no such list has no other wallet. */
const NO_OTHERS = still<readonly Elsewhere[]>({ is: 'known', value: [], at: 0 });
/** A cached row can still be read even when the whole is uncertain. */
export function usePlaces() {
  const plug = usePlug(),
    money = plug.money,
    moving = usePart(plug.holdings, (all) => all.some((h) => !h.aside && h.onItsWay)),
    rows = useLive<readonly Place[]>(money?.places ?? NOT_YET),
    missing = useLive<readonly Gap[]>(money?.gaps ?? NOT_YET),
    others = useLive<readonly Elsewhere[]>(money?.elsewhere ?? NO_OTHERS);
  return {
    places: 'value' in rows ? rows.value : [],
    gaps: 'value' in missing ? missing.value : [],
    byPlace: placeShares(rows, missing, moving, others),
  };
}
