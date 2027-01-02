/** What an order does to the other trades and to the bills, in the review: the last page before it goes, whichever way somebody came to it. */
import { useSyncExternalStore, type JSX } from 'react';
import { cmp } from '../../base/dec.ts';
import { shownOpenSums } from '../../base/dollars.ts';
import { impactLine, type ImpactSentence } from '../../base/draft-impact-words.ts';
import { oneLineOn } from '../../base/one-line.ts';
import { useLive } from '../../base/use-live.ts';
import { cover, veil } from '../../base/veil.ts';
import type { Dec, Draft, Live, Market, Plug } from '../../plug.ts';
import { useStill } from './kept.ts';

type Opening = Extract<Draft, { do: 'open' }>;
export interface OrderDanger {
  readonly line: ImpactSentence;
  /** It names the bill that falls short, so nothing beside it says that again. */
  readonly bill: boolean;
  /** The same order at the largest size that endangers nothing, where there is one. */
  readonly cut: Opening | null;
}
const NOTHING: Live<never> = { read: () => ({ is: 'loading' }), watch: () => () => {} };

/**
 * The same sentence the form says, from the same reading of the engine (`Plug.preview`). A typed or spoken order never sees the form.
 * It only says it: nothing here holds an order up. `still`: it is on its way, and what it became isn't what it would do.
 */
export function useDanger(plug: Plug, draft: Draft, m: Market | null | undefined, still: boolean): OrderDanger | null {
  const opens = draft.do === 'open' ? draft : null,
    of = <T,>(one: Live<T> | undefined): Live<T> => (opens && one ? one : NOTHING),
    safe = oneLineOn() ? plug.safeMoney : undefined,
    positions = useLive(of(plug.positions)),
    bills = useLive(of(plug.bills)),
    setting = useLive(of(safe?.setting)),
    target = setting.is === 'known' ? setting.value.target : null,
    counts = (bills.is === 'known' && bills.value.some((b) => !b.locked)) || (target !== null && cmp(target, '0') > 0),
    unread = (!!plug.bills && bills.is !== 'known') || (!!safe && setting.is !== 'known'),
    others = 'value' in positions && positions.value.some((p) => p.market !== opens?.market);
  useLive(of(plug.previewChanges));
  useLive(of(counts ? plug.money?.places : undefined));
  useLive(of(counts ? plug.money?.gaps : undefined));
  const read = (): OrderDanger | null => {
    if (!opens || !m || !(others || counts || unread)) return null;
    const v = plug.preview(opens);
    if (v.problems.some((p) => p.weight === 'stops')) return null;
    const line = impactLine(v.impact, {
      base: m.base,
      price: (opens.kind === 'limit' ? opens.price : opens.side === 'long' ? v.worst : null) ?? v.price ?? null,
      sizeStep: m.sizeStep,
      hasContext: true,
      sized: !!v.size,
      availableAfter: shownOpenSums(v).freeAfter,
      exactAfterFree: v.after?.free ?? null,
    });
    if (!line) return null;
    const over = (x: Dec | null): x is Dec => x !== null && cmp(x, '0') > 0;
    // In the dollars it is called by, as the form writes it: a size in coins would be too big again with the next price.
    const size = over(line.safeQuote)
      ? ({ in: 'quote', amount: line.safeQuote } as const)
      : over(line.safeBase)
        ? ({ in: 'base', amount: line.safeBase } as const)
        : null;
    return { line, bill: line.warn && !!v.impact?.billsInDanger.length, cut: line.cutLabel !== null && size ? { ...opens, size } : null };
  };
  return useStill(still ? null : read(), still);
}

/** `mark`: the figure that matters. `cut`: the press that makes the order smaller. Each product has its own. */
export function DangerWords({
  of: { line, cut },
  names,
  take,
}: {
  of: OrderDanger;
  names: { readonly line: string; readonly mark: string; readonly cut: string };
  take?: ((smaller: Opening) => void) | undefined;
}): JSX.Element {
  const hidden = useSyncExternalStore(veil.watch, veil.on),
    said = (words: string): string => (hidden ? cover(words) : words);
  return (
    <p className={`${names.line}${line.warn ? '' : ' unknown'}`} role="status">
      {line.parts.map((part, i) =>
        part.red ? (
          <span key={i} className={names.mark}>
            {said(part.text)}
          </span>
        ) : (
          said(part.text)
        ),
      )}
      {cut && take ? (
        <button type="button" className={names.cut} onClick={() => take(cut)}>
          {said(line.cutLabel!)}
        </button>
      ) : null}
    </p>
  );
}
