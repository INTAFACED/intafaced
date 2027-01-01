import type { Live, Plug } from '../plug';

/** One store for each name, so that a change in Settings reaches every open ticket: `kept` gives each caller a reader of its own. */
const keptBy = new WeakMap<Plug, Map<string, Live<never> & { set(next: never): void }>>();
export type Stored<T> = Live<T> & { set(next: T): unknown };
export function keptOnce<T>(p: Plug, name: string, create: () => Stored<T>): Stored<T> {
  const all = keptBy.get(p) ?? new Map<string, Live<never> & { set(next: never): void }>();
  keptBy.set(p, all);
  const known = all.get(name) as Stored<T> | undefined,
    one = known ?? create();
  if (!known) all.set(name, one as never);
  return one;
}
