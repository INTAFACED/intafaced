/** "What can I spend", asked in Search: the same sum as "You can spend" on Money, in one sentence and the places it lies in. */
import { cmp } from './dec.ts';
import { keepsSays } from './spend-day.ts';
import type { Dec, Live, Plug } from '../plug.ts';
import type { Pocket, SpendNow } from '../plug/spend.ts';

const IN: Record<Pocket, string> = { spending: 'in Spending', savings: 'in savings', wallet: 'in your wallet' },
  LATE_MS = 60_000;
export const asksSpend = (text: string): boolean =>
  /^(?:what|how much)(?: money)? (?:can|could|may) i (?:still )?spend(?: (?:now|right now|today))?\s*\?*$/i.test(text.trim());

const both = new WeakMap<Plug, Live<SpendNow | null>>();
/** The sum, which also speaks up when the account is frozen or opened again. */
export function spendLive(plug: Plug): Live<SpendNow | null> | undefined {
  const now = plug.spend?.now,
    standing = plug.person?.standing;
  if (!now || !standing) return now;
  const kept = both.get(plug);
  if (kept) return kept;
  const one: Live<SpendNow | null> = {
    read: () => now.read(),
    watch: (tell) => {
      const over = [now.watch(tell), standing.watch(tell)];
      return () => {
        for (const end of over) end();
      };
    },
  };
  both.set(plug, one);
  return one;
}

export interface CanSpend {
  readonly title: string;
  readonly words: string;
  /** Left out while nobody can say it. */
  readonly sum?: Dec;
}
/** Null: there is no sum of theirs to tell, and the question is answered in general. */
export function canSpend(plug: Plug, shown: (amount: Dec) => string, at = Date.now()): CanSpend | null {
  const now = plug.spend?.now.read(),
    standing = plug.person?.standing.read();
  if (!now) return null;
  if (now.is === 'loading' || standing?.is === 'loading') return { title: 'Reading what you can spend…', words: '' };
  if (now.is === 'unknown') return { title: 'What you can spend isn’t known right now', words: now.why };
  if (now.value === null) return null;
  if (standing && 'value' in standing && standing.value.is === 'frozen')
    return { title: `You can spend ${shown('0')}`, words: 'Your account is frozen, so nothing goes out.', sum: '0' };
  if (now.is === 'old' && at - now.at >= LATE_MS) return { title: 'What you can spend is being checked', words: 'It takes a moment.' };
  const day = plug.pay?.now.read(),
    kept = keepsSays(now.value, day && 'value' in day ? day.value?.today : undefined, shown),
    sum = (kept === null ? undefined : now.value.today) ?? now.value.now,
    there = now.value.parts.filter(({ amount }) => amount !== null && cmp(amount, '0') > 0),
    unread = now.value.parts.filter(({ amount }) => amount === null);
  return {
    title: `You can spend ${shown(sum)}${kept ? ' now' : ''}`,
    words: [
      ...(kept ? [kept] : []),
      ...(there.length ? [`${there.map(({ pocket, amount }) => `${shown(amount!)} ${IN[pocket]}`).join(', ')}.`] : []),
      ...(unread.length ? [`What lies ${unread.map(({ pocket }) => IN[pocket]).join(' and ')} can’t be read right now.`] : []),
      ...(!there.length && !unread.length ? ['Nothing to pay with outside trading yet.'] : []),
    ].join(' '),
    sum,
  };
}
