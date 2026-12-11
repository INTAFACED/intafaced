export type BaseRevisionChange =
  | { kind: 'open'; loaded: number; kept: number | null }
  | { kind: 'rebase'; loaded: number }
  | { kind: 'saved'; loaded: number }
  | { kind: 'refresh'; previous: number; loaded: number; formDirty: boolean };

export function nextBaseRevision(change: BaseRevisionChange): number {
  switch (change.kind) {
    case 'open':
      return change.kept ?? change.loaded;
    case 'rebase':
    case 'saved':
      return change.loaded;
    case 'refresh':
      return change.formDirty ? change.previous : change.loaded;
  }
}

export type BaseRevision = { id: string; revision: number };

export function expectedRevisionFor(base: BaseRevision | null, openId: string, onScreen: number): number {
  return base && base.id === openId ? base.revision : onScreen;
}

export function baseIsStale(base: BaseRevision | null, openId: string, onScreen: number): boolean {
  return expectedRevisionFor(base, openId, onScreen) !== onScreen;
}
