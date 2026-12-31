/**
 * The same call can come twice at once, because the answer to the first is late. The second one waits here until the first is through, and then finds
 * what came of it. Side by side it would be refused over what the first had just done, such as "there isn't enough", and that would be untrue.
 */
export function inTurn(): <T>(whose: string, work: () => Promise<T>) => Promise<T> {
  const last = new Map<string, Promise<unknown>>();
  return async (whose, work) => {
    const mine = (last.get(whose) ?? Promise.resolve()).then(work, work);
    last.set(whose, mine);
    try {
      return await mine;
    } finally {
      if (last.get(whose) === mine) last.delete(whose);
    }
  };
}
