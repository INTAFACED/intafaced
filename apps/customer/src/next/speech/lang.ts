/** Which language the app and the dollar shop speak on this device: the one that was chosen on it, else the browser's. The head script asks the same (`app/boot.ts`). */
import { useSyncExternalStore } from 'react';
import { chosen, isLang, onChoice } from './chosen.ts';
import type { Lang } from './speech.ts';

export { choose } from './chosen.ts';
/** The first of the browser's languages that we speak. */
export const spokenBy = (wants: readonly string[]): Lang => wants.map((one) => one.slice(0, 2).toLowerCase()).find(isLang) ?? 'en';
export const lang = (): Lang => chosen() ?? spokenBy(navigator.languages ?? []);
export const useLang = (): Lang => useSyncExternalStore(onChoice, lang, lang);
