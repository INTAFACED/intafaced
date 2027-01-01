/** "What can I spend", asked in Search: the same sum as "You can spend" on Money, in one sentence and the places it lies in. */
import { broughtSays } from './brought.ts';
import { cmp } from './dec.ts';
import { hadWords } from './locale.ts';
import { spendNow } from './spend-now.ts';
import type { Dec, Live, Plug } from '../plug.ts';
import type { Pocket, SpendNow } from '../plug/spend.ts';

const IN: Record<Pocket, string> = { spending: 'in Spending', savings: 'in savings', wallet: 'in your wallet' };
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
  const now = spendNow(plug.spend?.now.read(), plug.pay?.now.read(), plug.person?.standing.read(), at);
  if (!now) return null;
  if (now.is === 'reading') return { title: 'Reading what you can spend…', words: '' };
  if (now.is === 'unknown') return { title: 'What you can spend isn’t known right now', words: now.why };
  if (now.is === 'late') {
    const kept = now.says(shown);
    return {
      title: 'What you can spend is being checked',
      words: [`${hadWords(now.at, 'You could spend')}: ${shown(now.sum)}.`, ...(kept ? [kept] : [])].join(' '),
    };
  }
  const { sum, held } = now,
    kept = now.says(shown);
  if (held === 'frozen') return { title: `You can spend ${shown(sum)}`, words: kept!, sum };
  const there = now.of.parts.filter(({ amount }) => amount !== null && cmp(amount, '0') > 0),
    unread = now.of.parts.filter(({ amount }) => amount === null),
    name = now.of.brought?.name,
    beside = broughtSays(now.of.brought, shown);
  return {
    title: `You can spend ${shown(sum)}${kept ? ' now' : ''}`,
    words: [
      ...(kept ? [kept] : []),
      ...(there.length ? [`${there.map(({ pocket, amount }) => `${shown(amount!)} ${IN[pocket]}`).join(', ')}.`] : []),
      ...(unread.length
        ? [
            `What lies ${unread.map(({ pocket }) => (pocket === 'wallet' && name ? `in ${name}` : IN[pocket])).join(' and ')} can’t be read right now.`,
          ]
        : []),
      ...(beside.length ? [`${beside.join(', ')}.`] : []),
      ...(!there.length && !unread.length && !beside.length ? ['No spendable balance outside Trading.'] : []),
    ].join(' '),
    sum,
  };
}
