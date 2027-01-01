/** The language somebody chose on this device. It is read before the app is here, so nothing comes with it. */
import type { Lang } from './speech.ts';

const KEPT = 'if.speech';
export const isLang = (it: unknown): it is Lang => it === 'en' || it === 'es';
let here: Lang | null = null;
const hears = new Set<() => void>();
/** Null: they never chose. */
export const chosen = (): Lang | null => {
  if (here) return here;
  try {
    const kept = localStorage.getItem(KEPT);
    return isLang(kept) ? kept : null;
  } catch {
    return null;
  }
};
export function choose(next: Lang): void {
  here = next;
  try {
    localStorage.setItem(KEPT, next);
  } catch {
    /* only this page knows it */
  }
  hears.forEach((hear) => hear());
}
/** Tells of a choice made on this page. */
export function onChoiceHere(hear: () => void): () => void {
  hears.add(hear);
  return () => void hears.delete(hear);
}
/** Tells of a choice made here or in another tab of this device. */
export function onChoice(hear: () => void): () => void {
  const elsewhere = (e: StorageEvent): void => {
    if (e.key !== KEPT) return;
    here = null;
    hear();
  };
  hears.add(hear);
  window.addEventListener('storage', elsewhere);
  return () => {
    hears.delete(hear);
    window.removeEventListener('storage', elsewhere);
  };
}
