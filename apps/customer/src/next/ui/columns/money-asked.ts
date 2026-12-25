/** The review of a move of money, from its first moment on: the amount that was asked for, and one real way to ask again while nobody answers. */
import type { Dec } from '../../plug.ts';
import type { Money, MoneyDraft, MoneyPreview, MoneyReviewed } from '../../plug/money.ts';
import { firstFor } from './can.ts';
import { useKnown, usePlug, type Step } from './kit.tsx';
import { useKept } from './kept.ts';
import type { useReview } from './sure.tsx';

type Sums = Pick<MoneyPreview, 'amount' | 'arrives'>;
/** By the sums that the form had, or else as it was typed. Null: all of it, while nobody can say how much that is. */
function sumsOf(money: Pick<Money, 'preview'>, d: MoneyDraft): Sums {
  const v = money.preview(d);
  return v.amount !== null && !v.problems.some((p) => p.weight === 'stops')
    ? { amount: v.amount, arrives: v.arrives }
    : { amount: d.amount === 'all' ? null : d.amount, arrives: null };
}
/** The review's own sums once it is there. */
export function useAsked(money: Pick<Money, 'preview'>, draft: MoneyDraft, r: MoneyReviewed | null): Sums {
  const first = useKept([JSON.stringify(draft)], () => sumsOf(money, draft));
  return r?.preview ?? first;
}
/** The amount, or in words that it is all of it while nobody can say how much that is. */
export const amountIs = (x: Dec | null, says: (x: Dec) => string, all = 'all of it'): string => (x === null ? all : says(x));

/** What comes first before this can go to somebody (`firstFor`), also where the ways and the moves are read only after the page opened. */
export function useFirst(d: MoneyDraft | null, held: boolean): ReturnType<typeof firstFor> {
  const plug = usePlug();
  useKnown(plug.money?.ways);
  useKnown(plug.money?.moves);
  useKnown(plug.money?.gaps);
  return held ? firstFor(plug, d) : null;
}

/** What stands in the place of the review's sentence, and the press that asks anew. `retry` null: there is nothing to ask again. */
export function waitsFor({ r, old, no, slow, step, again }: ReturnType<typeof useReview<MoneyDraft, MoneyReviewed>>): {
  waits: string | null;
  retry: Step | null;
} {
  return {
    waits: r && !old ? null : slow ? 'This takes longer than usual. Nothing is sent yet.' : 'Reading the rules…',
    retry: no ? (step ?? null) : slow ? { words: 'Try again', start: async () => again() } : null,
  };
}
