/** "What can I spend", asked in Search: the same sum as "You can spend" on Money, in one sentence and the places it lies in. */
import { broughtSays, walletOr } from './brought.ts';
import { cmp } from './dec.ts';
import { hadWords } from './locale.ts';
import { spendNow } from './spend-now.ts';
import type { Dec, Known, Live, Plug } from '../plug.ts';
import type { Pocket, SpendNow } from '../plug/spend.ts';

const IN: Record<Pocket, string> = { spending: 'in Spending', savings: 'in savings', wallet: 'in your wallet' };
export const asksSpend = (text: string): boolean =>
  /^(?:what|how much)(?: money)? (?:can|could|may) i (?:still )?spend(?: (?:now|right now|today))?\s*\?*$/i.test(text.trim());

const readings = new WeakMap<Plug, Live<SpendNow | null>>();
/** Search follows the same readings as Money and Pay, and who is signed in, even when the balance stays put. */
export function spendLive(plug: Plug): Live<SpendNow | null> | undefined {
  const now = plug.spend?.now,
    pay = plug.pay?.now,
    standing = plug.person?.standing,
    who = plug.who;
  if (!now || (!standing && !pay && !who)) return now;
  const kept = readings.get(plug);
  if (kept) return kept;
  const sources = [now, pay, standing, who];
  let last: { inputs: readonly unknown[]; snapshot: Known<SpendNow | null> } | undefined;
  const one: Live<SpendNow | null> = {
    read: () => {
      // React compares snapshots by identity. A notification alone doesn't change an open answer.
      const sum = now.read(),
        inputs = [sum, pay?.read(), standing?.read(), who?.read()];
      if (!last || inputs.some((input, i) => input !== last?.inputs[i])) last = { inputs, snapshot: { ...sum } };
      return last.snapshot;
    },
    watch: (tell) => {
      const over = sources.map((source) => source?.watch(tell));
      return () => {
        for (const end of over) end?.();
      };
    },
  };
  readings.set(plug, one);
  return one;
}

export interface CanSpend {
  readonly title: string;
  readonly words: string;
  /** Left out while nobody can say it. */
  readonly sum?: Dec;
}
/** Somebody signed in whose account has no such figure here. What lies in Trading is no answer to what they can spend. */
const NO_FIGURE: CanSpend = {
  title: 'What you can spend isn’t known right now',
  words: 'Money in Trading can’t pay a shop or a friend directly.',
};
/** Null: a visitor has no sum of their own, and the question is answered in general. */
export function canSpend(plug: Plug, shown: (amount: Dec) => string, at = Date.now()): CanSpend | null {
  const now = spendNow(plug.spend?.now.read(), plug.pay?.now.read(), plug.person?.standing.read(), at);
  if (!now) {
    const who = plug.who.read();
    return 'value' in who && who.value.as === 'person' ? NO_FIGURE : null;
  }
  if (now.is === 'reading') return { title: 'Reading what you can spend…', words: '' };
  if (now.is === 'unknown') return { title: NO_FIGURE.title, words: now.why };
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
  const there = now.parts.filter(({ amount }) => amount !== null && cmp(amount, '0') > 0),
    unread = now.parts.filter(({ amount }) => amount === null),
    name = now.of.brought?.name,
    beside = broughtSays(now.of.brought, shown),
    inIt = (pocket: Pocket): string => (pocket === 'wallet' ? `in ${walletOr(now.of.brought, 'your wallet')}` : IN[pocket]);
  return {
    title: `You can spend ${shown(sum)}${kept ? ' now' : ''}`,
    words: [
      ...(kept ? [kept] : []),
      ...(there.length ? [`${there.map(({ pocket, amount }) => `${shown(amount!)} ${inIt(pocket)}`).join(', ')}.`] : []),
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
