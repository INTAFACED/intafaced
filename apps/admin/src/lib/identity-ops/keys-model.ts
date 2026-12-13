import { isRecord } from '@intafaced/contracts/guards';

export interface KeyState {
  readonly activeKeyId: string;
  readonly previousKeyIds: readonly string[];
  readonly activatedAt: string | null;
  readonly availableKeyIds: readonly string[];
}

const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

export function readKeyState(raw: unknown): KeyState | null {
  if (!isRecord(raw)) return null;
  const { activeKeyId, previousKeyIds, activatedAt, nextRemoval, availableKeyIds } = raw;
  if (typeof activeKeyId !== 'string' || !strings(previousKeyIds) || !strings(availableKeyIds)) return null;
  if (!(activatedAt === null || typeof activatedAt === 'string')) return null;
  if (!(nextRemoval === null || strings(nextRemoval))) return null;
  return { activeKeyId, previousKeyIds, activatedAt, availableKeyIds };
}

export function rotationCandidates(state: KeyState): readonly string[] {
  const inUse = new Set([state.activeKeyId, ...state.previousKeyIds]);
  return state.availableKeyIds.filter((id) => !inUse.has(id));
}

export function removalIds(state: KeyState): string | null {
  return state.previousKeyIds.length === 0 ? null : [...state.previousKeyIds].sort().join(',');
}
