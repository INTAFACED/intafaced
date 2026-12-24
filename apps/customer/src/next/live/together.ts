interface Batch<T> {
  readonly names: Set<string>;
  /** Those who still wait for it. */
  waiting: number;
  sent: AbortController | null;
  readonly answer: Promise<ReadonlyMap<string, T> | null>;
}

/**
 * Reads of the same moment go out as one question. Whatever its answer leaves out is asked `alone`, which also says why it can't be read,
 * and all of them are when there is no answer (null).
 */
export function together<T>(
  ask: (names: readonly string[], signal: AbortSignal) => Promise<ReadonlyMap<string, T> | null>,
  alone: (name: string, signal: AbortSignal) => Promise<T>,
  most: number,
): (name: string, signal: AbortSignal) => Promise<T> {
  let open: Batch<T> | null = null;
  const begin = (): Batch<T> => {
    const batch: Batch<T> = {
      names: new Set(),
      waiting: 0,
      sent: null,
      answer: new Promise((go) => setTimeout(go, 0)).then(() => {
        if (open === batch) open = null;
        if (batch.waiting === 0) return null;
        batch.sent = new AbortController();
        return ask([...batch.names], batch.sent.signal);
      }),
    };
    return batch;
  };
  return async (name, signal) => {
    if (!open || open.names.size >= most) open = begin();
    const batch = open;
    batch.names.add(name);
    batch.waiting += 1;
    const leave = () => {
      batch.waiting -= 1;
      if (batch.waiting === 0) batch.sent?.abort();
    };
    signal.addEventListener('abort', leave, { once: true });
    const answer = (await batch.answer)?.get(name);
    signal.removeEventListener('abort', leave);
    return answer ?? alone(name, signal);
  };
}
