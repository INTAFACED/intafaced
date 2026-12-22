import type { SharedRead } from './shared-read';

export interface Said<T> {
  readonly data: T | null;
  readonly quiet: boolean;
  readonly old: boolean;
}

export function saidBy<T>(read: Pick<SharedRead<T>, 'data' | 'failure' | 'lastSaid'>): Said<T> {
  const data = read.data ?? read.lastSaid ?? null;
  return { data, quiet: data !== null && read.failure !== null, old: data !== null && read.data === null };
}
