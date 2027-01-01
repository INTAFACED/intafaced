/** Which language this device wants: the one that was chosen on it, else the browser's. */
import { useSyncExternalStore } from 'react';
import type { Lang } from './speech.ts';

const KEPT = 'if.speech';
const isLang = (it: unknown): it is Lang => it === 'en' || it === 'es';
/** The first of the browser's languages that we speak. */
export const spokenBy = (wants: readonly string[]): Lang => wants.map((one) => one.slice(0, 2).toLowerCase()).find(isLang) ?? 'en';

let chosen: Lang | null = null;
const hears = new Set<() => void>();
const keeps = (): string | null => {
  try {
    return localStorage.getItem(KEPT);
  } catch {
    return null;
  }
};
export const lang = (): Lang => {
  const kept = chosen ?? keeps();
  return isLang(kept) ? kept : spokenBy(navigator.languages ?? []);
};
export function choose(next: Lang): void {
  chosen = next;
  try {
    localStorage.setItem(KEPT, next);
  } catch {
    /* only this page knows it */
  }
  hears.forEach((hear) => hear());
}
function watch(hear: () => void): () => void {
  // Another tab of the same device chose.
  const elsewhere = (e: StorageEvent): void => {
    if (e.key !== KEPT) return;
    chosen = null;
    hear();
  };
  hears.add(hear);
  window.addEventListener('storage', elsewhere);
  return () => {
    hears.delete(hear);
    window.removeEventListener('storage', elsewhere);
  };
}
export const useLang = (): Lang => useSyncExternalStore(watch, lang, lang);
