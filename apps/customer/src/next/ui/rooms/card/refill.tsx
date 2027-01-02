/** What was missing in Spending at a shop, brought there in one press: from the wallet, which takes nothing for it, or else from trading, and from there only what no open trade needs. */
import { noLess } from '../../../base/cents.ts';
import type { JSX } from 'react';
import { add, cmp, sub } from '../../../base/dec.ts';
import type { Dec } from '../../../plug.ts';
import type { Move } from '../../../plug/money.ts';
import { useKnown, usePlug } from '../../columns/kit.tsx';
import { cash } from '../../columns/figure.ts';
import type { Page } from '../../columns/trail.ts';
import { brief } from '../family.tsx';

const FROM = [
  ['wallet', 'your wallet'],
  ['trading', 'trading'],
] as const;
/** The money is there, it is coming, it can come, or none of it can. */
export type Refill =
  | { readonly is: 'there' }
  | { readonly is: 'coming'; readonly words: string; readonly page: Page }
  | { readonly is: 'can'; readonly words: string; readonly page: Page }
  | null;
/** What a card can spend is read some seconds after money arrived, so until then it is still coming. */
const READ_MS = 30_000;
const isComing = (m: Move): boolean =>
  m.to.where === 'spending' &&
  m.asset === 'USDC' &&
  (m.state === 'moving' || m.state === 'asking' || (m.state === 'arrived' && Date.now() - (m.endedAt ?? 0) < READ_MS));

/** `price`: what the shop asked. `has`: what Spending has for a card now. Null: nobody can say. */
export function useRefill(price: Dec, has: Dec | null): Refill {
  const { money, spend } = usePlug(),
    coming = useKnown(money?.moves)?.find(isComing);
  // Both are asked below, and what they answer changes with these.
  useKnown(money?.ways);
  useKnown(spend?.trading);
  if (has === null || !money) return null;
  if (cmp(has, price) >= 0) return { is: 'there' };
  if (coming) {
    const from = FROM.find(([where]) => where === coming.from.where)?.[1];
    return {
      is: 'coming',
      words:
        coming.state === 'asking'
          ? 'Checking whether your transfer arrived. Don’t send it again.'
          : `${coming.arrives === null ? 'Your transfer' : cash(coming.arrives)} is on its way${from ? ` from ${from}` : ''}. Try again once it is in Spending.`,
      page: { k: 'move', id: coming.id },
    };
  }
  const lack = sub(price, has);
  for (const [from, name] of FROM) {
    const move = (amount: Dec) => ({ do: 'move', asset: 'USDC', amount, from, to: 'spending' }) as const,
      all = noLess(add(lack, money.preview(move(lack)).fee ?? '0'));
    if (money.preview(move(all)).problems.some((one) => one.weight === 'stops')) continue;
    // Trading only gives what leaves every open trade its way to its stop.
    if (from === 'trading' && !spend?.mayLeave(all)) continue;
    return { is: 'can', words: `Transfer ${brief(all)} from ${name}`, page: { k: 'shift', from, to: 'spending', amount: all } };
  }
  return null;
}
/** The press beside the refusal. It opens the form that is there for every move, filled in, and its review says what it costs. */
export function RefillPress({ refill, goes, add: more }: { refill: Refill; goes(page: Page): void; add(): void }): JSX.Element | null {
  if (refill?.is === 'there') return null;
  return (
    <button type="button" className="m-copy" onClick={() => (refill ? goes(refill.page) : more())}>
      {refill === null ? 'Add money' : refill.is === 'coming' ? 'View transfer' : refill.words}
    </button>
  );
}
