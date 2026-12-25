import type { Loadable } from './types';

export interface Source<T> {
  subscribe(listener: () => void): () => void;
  getSnapshot(): Loadable<T>;
}

type Snap<S> = S extends Source<infer T> ? Loadable<T> : never;
export type AnySource = Source<unknown>;
export type Snaps<I extends readonly AnySource[]> = { [K in keyof I]: Snap<I[K]> };

export function combine<const I extends readonly AnySource[], R>(sources: I, project: (snaps: Snaps<I>) => Loadable<R>): Source<R> {
  let lastInputs: readonly Loadable<unknown>[] | null = null;
  let lastResult: Loadable<R> = { status: 'loading' };
  return {
    subscribe(listener) {
      const unsubs = sources.map((s) => s.subscribe(listener));
      return () => unsubs.forEach((u) => u());
    },
    getSnapshot() {
      const inputs = sources.map((s) => s.getSnapshot() as Loadable<unknown>);
      if (lastInputs && inputs.every((snap, i) => snap === lastInputs![i])) return lastResult;
      lastInputs = inputs;
      lastResult = project(inputs as unknown as Snaps<I>);
      return lastResult;
    },
  };
}
