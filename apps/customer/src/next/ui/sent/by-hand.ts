/** How many orders somebody has sent through their review. The first keeps its whole receipt, and after ten of them one-click trading is offered, once. */
import { keptOnce, type Stored } from '../../base/kept.ts';
import type { Draft, Known, Outcome, Plug } from '../../plug.ts';
import { useLive } from '../../base/use-live.ts';
import { NOT_YET } from '../../base/known.ts';
import { LATE, sentOf } from './sent.ts';

const val = <T>(now: Known<T>): T | undefined => ('value' in now ? now.value : undefined);
interface ByHand {
  readonly sent: number;
  /** They have answered, either way: it isn't offered again. */ readonly offered?: true;
}
const NONE: ByHand = { sent: 0 },
  ENOUGH = 10;
const shelf = (p: Plug): Stored<ByHand> | null => (p.kept ? keptOnce(p, 'desk:by-hand', () => p.kept!('desk:by-hand', NONE)) : null);
const now = (p: Plug): ByHand => {
  const one = shelf(p);
  (one as { look?(): unknown } | null)?.look?.();
  return (one && val(one.read())) ?? NONE;
};
export function countHand(p: Plug, d: Draft, out: Outcome): void {
  if (out.result !== 'accepted' || (d.do !== 'open' && d.do !== 'close' && d.do !== 'ladder')) return;
  const was = now(p);
  // Nothing is asked of the count past that, and nothing that is kept is written for nothing.
  if (was.sent < ENOUGH) shelf(p)?.set({ ...was, sent: was.sent + 1 });
}
/** Nobody has sent one here before, and the exchange lists nothing else that filled. */
function isFirst(p: Plug, out: Extract<Outcome, { result: 'accepted' }>): boolean {
  if (now(p).sent > 0) return false;
  const mine = new Set(out.orders.map((id) => id.toLowerCase())),
    records = p.records && val(p.records.read());
  return !records?.some((r) => r.did !== null && !mine.has(r.id.toLowerCase()));
}
/**
 * Whether what became of it is said in a line beside the work, and not in a page over it. A newcomer sees the first receipt whole. Closing everything and
 * setting every stop have a list to read, and whoever walks away waits for "You can go". And where nothing has left yet, or a step is missing first, the order is still being asked about.
 */
export function goesSmall(p: Plug, d: Draft, out: Outcome): boolean {
  // Without the line nobody would hear of it.
  if (!sentOf(p).stand()) return false;
  if (d.do === 'close all' || d.do === 'protect all' || d.do === 'leave' || d.do === 'withdraw') return false;
  if (out.result === 'refused') return !LATE.has(out.code) && !val(p.who.read())?.next;
  return out.result === 'unanswered' || (d.do !== 'open' && d.do !== 'ladder') || !isFirst(p, out);
}
/** An order that has left needs nobody at its review any more. So long its answer may still come there, because most are faster. */
export const ANSWERS_MS = 1_000;
/** What an order that just left is called until its answer is there. */
export const ON_ITS_WAY: Outcome = { result: 'unanswered', words: 'Sent. Waiting for the exchange' };
/** Whether the wait for its answer goes on in the line, so that the next order can begin. Not for a first one: its receipt opens whole. */
export const waitsSmall = (p: Plug, d: Draft): boolean =>
  goesSmall(p, d, { result: 'accepted', filled: '0', price: null, orders: [], protected: false });
/** The one offer. `on`: it is switched on already, or can't be here. */
export function useOffer(p: Plug, on: boolean): { readonly stands: boolean; answer(): void } {
  const one = shelf(p),
    kept = val(useLive<ByHand>(one ?? NOT_YET));
  return { stands: !on && !!kept && kept.sent >= ENOUGH && !kept.offered, answer: () => one?.set({ ...now(p), offered: true }) };
}
