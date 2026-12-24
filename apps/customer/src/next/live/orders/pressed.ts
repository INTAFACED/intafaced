/**
 * What somebody pressed and what is still being checked: nothing of it has left. It is written down in the browser, because a page that goes away in
 * between takes its answer with it, and then nobody would hear that nothing was sent.
 */
import { z } from 'zod';
import type { Box, Held } from '../../../features/trade/plain';
import { clock, coinOf } from './words';

const shape = z.object({
  review: z.string(),
  market: z.string(),
  does: z.enum(['open', 'close', 'other']),
  since: z.number(),
  account: z.string().optional(),
});
export type Pressed = Pick<Held, 'review' | 'market' | 'does' | 'since' | 'account'>;

export function pressBook(owner: string, box: Box = localStorage) {
  const mine = `if.next.pressed.${owner.toLowerCase()}.`;
  const at = (review: string): Pressed | null => {
    try {
      return shape.safeParse(JSON.parse(box.getItem(mine + review) ?? 'null')).data ?? null;
    } catch {
      return null;
    }
  };
  return {
    /** It only tells: where nothing can be written down, the order goes its way all the same. */
    put({ review, market, does, since, account }: Pressed): void {
      try {
        box.setItem(mine + review, JSON.stringify({ review, market, does, since, account }));
      } catch {
        // full, or a private window
      }
    },
    at,
    drop(review: string): void {
      try {
        box.removeItem(mine + review);
      } catch {
        // then it stays, and an order that did leave is on the list of those that did
      }
    },
    list(): Pressed[] {
      const names = Array.from({ length: box.length }, (_, i) => box.key(i)).filter((name) => name?.startsWith(mine));
      return names.flatMap((name) => at(name!.slice(mine.length)) ?? []);
    },
  };
}

export function unsentWords({ market, does, since }: Pressed): string {
  const coin = coinOf(market);
  const what = does === 'close' ? `Your close of ${coin}` : does === 'open' ? `Your order in ${coin}` : `Your change in ${coin}`;
  return `${what} at ${clock(since)} was not sent: the page was closed or loaded again while it was still being checked. Nothing went out.`;
}
