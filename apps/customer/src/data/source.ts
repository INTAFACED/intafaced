import type { Loadable } from './types';

export interface Source<T> {
  subscribe(listener: () => void): () => void;
  getSnapshot(): Loadable<T>;
}
