import { EMPTY_DOC, parseDoc, type DrawingDoc } from './model';

export const drawingsKey = (userId: string | null, workbench: string, symbol: string): string =>
  `charts-drawings:${userId ?? 'guest'}:${workbench}:${symbol}`;

export function readDoc(storage: Pick<Storage, 'getItem'> | null, key: string): DrawingDoc {
  try {
    const raw = storage?.getItem(key) ?? null;
    if (raw === null) return EMPTY_DOC;
    return parseDoc(JSON.parse(raw)) ?? EMPTY_DOC;
  } catch {
    return EMPTY_DOC;
  }
}

export function deviceStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

const ROOM_WORKBENCH = 'main';
export const roomDrawings = (userId: string | null, symbol: string): DrawingDoc =>
  readDoc(deviceStorage(), drawingsKey(userId, ROOM_WORKBENCH, symbol));

export function writeDoc(storage: Pick<Storage, 'setItem'> | null, key: string, doc: DrawingDoc): boolean {
  try {
    if (!storage) return false;
    storage.setItem(key, JSON.stringify(doc));
    return true;
  } catch {
    return false;
  }
}
