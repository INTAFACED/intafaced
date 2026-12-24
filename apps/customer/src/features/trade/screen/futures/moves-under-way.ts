import { useSyncExternalStore } from 'react';
import { z } from 'zod';
import { keptHere } from '../../../../shared/kept-here';
import { surelyNotSent, type AroundSend } from '../../venue/send-action';

const oldSchema = z.object({
  /** The exchange's client id of it, or the name our own engine keeps it under. */
  id: z.string(),
  price: z.string(),
  on: z.enum(['venue', 'engine']),
});
const moveSchema = z.object({
  owner: z.string(),
  symbol: z.string(),
  role: z.enum(['stop_loss', 'take_profit']),
  /** The new one: our own name for it, and the exchange's client id. */
  name: z.string(),
  id: z.string(),
  /** The name our service knows the sending of it by. Null: it rested already when this move began. */
  key: z.string().nullable(),
  to: z.string(),
  /** Those that it takes the place of, and that aren't known to be gone. */
  old: z.array(oldSchema),
  at: z.number(),
});
export type LeftExit = Readonly<z.infer<typeof oldSchema>>;
export type MoveUnderWay = Readonly<z.infer<typeof moveSchema>>;

/** No signature is good for longer than the exchange's two days. */
const KEPT_MS = 4 * 24 * 60 * 60_000;
const NAME = 'if.exit.move.';
const watchers = new Set<() => void>();
const changed = () => {
  for (const one of watchers) one();
};

function read(name: string): MoveUnderWay | null {
  try {
    const one = moveSchema.safeParse(JSON.parse(keptHere.get(name) ?? 'null')).data ?? null;
    return one && Date.now() - one.at < KEPT_MS ? one : null;
  } catch {
    return null;
  }
}
const all = (): MoveUnderWay[] =>
  keptHere
    .names()
    .filter((name) => name.startsWith(NAME))
    .flatMap((name) => read(name) ?? [])
    .sort((a, b) => a.at - b.at);

/**
 * Stops and targets that a new one takes the place of, from the step in which the new one leaves until each old one is gone. It is kept
 * in the browser: whatever happens to the answer or to this page, the desk still knows which of two that rest is the old one.
 */
export const movesUnderWay = {
  of: (owner: string): MoveUnderWay[] => all().filter((one) => one.owner.toLowerCase() === owner.toLowerCase()),
  named: (name: string): MoveUnderWay[] => all().filter((one) => one.name === name),
  has: (id: string): boolean => read(`${NAME}${id.toLowerCase()}`) !== null,
  put(move: MoveUnderWay) {
    keptHere.set(`${NAME}${move.id.toLowerCase()}`, JSON.stringify(move));
    changed();
  },
  drop(id: string) {
    keptHere.drop(`${NAME}${id.toLowerCase()}`);
    changed();
  },
  /** This one rests no more. */
  gone(oldId: string) {
    const isIt = (one: LeftExit) => one.id.toLowerCase() === oldId.toLowerCase();
    for (const move of all()) {
      if (!move.old.some(isIt)) continue;
      const old = move.old.filter((one) => !isIt(one));
      if (old.length > 0) movesUnderWay.put({ ...move, old });
      else movesUnderWay.drop(move.id);
    }
  },
};

/** Goes around the step in which the new one leaves, so that a page that is gone the next moment has still written it down. */
export const writtenDown =
  (move: Omit<MoveUnderWay, 'id' | 'key' | 'at'>, around: AroundSend = (send) => send()): AroundSend =>
  async (send, proof) => {
    if (proof.by !== 'order' || move.old.length === 0) return around(send, proof);
    const first = !movesUnderWay.has(proof.id);
    if (first) movesUnderWay.put({ ...move, id: proof.id, key: proof.key, at: Date.now() });
    const answer = await around(send, proof);
    // A refusal of a second try says nothing about the first.
    if (surelyNotSent(answer) && (first || answer.kind === 'outcome')) movesUnderWay.drop(proof.id);
    return answer;
  };

/** What this page is busy with: moves that it `sends` right now, and old ones that a press on the screen already `offers` to take off. */
type Attends = 'sends' | 'offers';
const attended = new Map<string, number>();
const under = (as: Attends, id: string) => `${as}:${id.toLowerCase()}`;
export function attend(as: Attends, ids: readonly string[]): () => void {
  for (const id of ids) attended.set(under(as, id), (attended.get(under(as, id)) ?? 0) + 1);
  let over = false;
  return () => {
    if (over) return;
    over = true;
    for (const id of ids) {
      const left = attended.get(under(as, id))! - 1;
      if (left > 0) attended.set(under(as, id), left);
      else attended.delete(under(as, id));
    }
  };
}
export const isAttended = (as: Attends, ids: readonly string[]): boolean => ids.some((id) => attended.has(under(as, id)));

function watch(onChange: () => void): () => void {
  watchers.add(onChange);
  window.addEventListener('storage', onChange);
  return () => {
    watchers.delete(onChange);
    window.removeEventListener('storage', onChange);
  };
}
/** The names of the moves under way, as one text: the same while nothing changed. */
export const useMovesUnderWay = (owner: string): string =>
  useSyncExternalStore(watch, () =>
    movesUnderWay
      .of(owner)
      .map((one) => one.id)
      .join(),
  );
