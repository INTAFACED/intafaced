/** The review of a move of money, from its first moment on: the amount that was asked for, and one real way to ask again while nobody answers. */
import { useState } from 'react';
import type { Dec, Plug } from '../../plug.ts';
import type { First } from '../../base/command/rows.ts';
import type { Money, MoneyDraft, MoneyPreview, MoneyReviewed } from '../../plug/money.ts';
import type { SavingsPart } from '../../plug/rooms/savings.ts';
import { firstFor, firstSays } from './can-pay.ts';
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

/** So long the wallet is read again after savings came in, until the form sees them. */
const SEEN_MS = 15_000;
const SAVED_FIRST = 'Take it out of savings first';
/** Takes what this needs out of savings, and waits until the wallet shows it. Answers why it couldn't, or null. */
async function bringSaved(plug: Plug, d: MoneyDraft, need: Dec): Promise<string | null> {
  try {
    const answer = await ((await plug.more!.part('savings')) as SavingsPart).bring(need);
    const no = answer?.words ?? null,
      until = Date.now() + SEEN_MS;
    while (!no && Date.now() < until && plug.money!.preview(d).problems.some((p) => p.weight === 'stops'))
      await new Promise((done) => setTimeout(done, 300));
    return no;
  } catch {
    return 'Your savings can’t be reached right now. Try again in a moment.';
  }
}
/** What `firstFor` says, for the sheet in the desk's Search. */
export function firstStep(plug: Plug, d: MoneyDraft): First | null {
  const first = firstFor(plug, d);
  if (!first) return null;
  if (first.move) {
    const { from, to } = first.move;
    return {
      words: null,
      press: { title: firstSays(plug, d)!, move: { do: 'move', asset: d.asset, amount: first.amount, from, to } },
    };
  }
  const { words, need } = first;
  return { words, ...(need ? { press: { title: SAVED_FIRST, bring: () => bringSaved(plug, d, need) } } : {}) };
}
/**
 * What comes first before this can go to somebody (`firstFor`), also where the ways and the moves are read only after the page opened. `step`: the press that
 * takes what is missing out of savings. It pays nothing, so it needs no review: their own money comes into their own wallet. `then`: once it is there.
 */
export function useFirst(
  d: MoneyDraft | null,
  held: boolean,
  then?: () => void,
): (NonNullable<ReturnType<typeof firstFor>> & { readonly step?: Step }) | null {
  const plug = usePlug(),
    [at, put] = useState<{ need: Dec; no: string | null } | null>(null);
  useKnown(plug.spend?.now);
  useKnown(plug.money?.ways);
  useKnown(plug.money?.moves);
  useKnown(plug.money?.gaps);
  const first = held ? firstFor(plug, d) : null;
  if (!d || !first || first.move || !first.need) return first;
  const { need } = first,
    mine = at?.need === need ? at : null,
    busy = !!mine && mine.no === null;
  const start = async (): Promise<void> => {
    if (busy) return;
    put({ need, no: null });
    const no = await bringSaved(plug, d, need);
    put(no === null ? null : { need, no });
    if (no === null) then?.();
  };
  return {
    ...first,
    words: mine?.no ?? first.words,
    step: { words: busy ? 'Taking it out of savings…' : SAVED_FIRST, start },
  };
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
