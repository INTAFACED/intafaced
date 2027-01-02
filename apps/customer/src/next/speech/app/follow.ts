/** The whole app in the language that was chosen, and in the browser's own where nobody chose. English needs nothing for it, and each other language comes as one file of its own. */
import { useSyncExternalStore } from 'react';
import { onChoiceHere } from '../chosen.ts';
import { lang } from '../lang.ts';
import type { Lang } from '../speech.ts';

interface Voice {
  speak(): void;
  hush(): void;
}
type Other = Exclude<Lang, 'en'>;
const COMES: Readonly<Record<Other, () => Promise<Voice>>> = {
  es: () => import('./spanish/index.ts').then((it) => ({ speak: it.speakSpanish, hush: it.speakEnglish })),
  id: () => import('./indonesian/index.ts').then((it) => ({ speak: it.speakIndonesian, hush: it.speakEnglish })),
};
const here = new Map<Lang, Voice>();
let speaks: Lang = 'en';
const hears = new Set<() => void>(),
  hear = (f: () => void): (() => void) => {
    hears.add(f);
    return () => void hears.delete(f);
  },
  now = (): Lang => speaks;
/**
 * What the app speaks, once its file is here. For what stands around the rooms: a room that switches by itself draws nothing anew, so its bar and the way to
 * the other rooms say their words again through this, and nothing that was typed is lost.
 */
export const useAppSpeaks = (): Lang => useSyncExternalStore(hear, now, now);
/** True: it speaks another language from now on. */
function speak(): boolean {
  const wants = lang();
  if (wants === speaks) return false;
  if (wants === 'en') here.get(speaks)?.hush();
  else if (here.has(wants)) here.get(wants)!.speak();
  else return false;
  speaks = wants;
  hears.forEach((f) => f());
  return true;
}
/** Before the first page is drawn. A file that doesn't come leaves the app in the language it has. */
export async function speakChosen(): Promise<boolean> {
  const wants = lang();
  if (wants !== 'en' && !here.has(wants)) {
    const voice = await COMES[wants]().catch(() => null);
    if (voice) here.set(wants, voice);
  }
  return speak();
}
/**
 * `draw`: every page says its words again. Who changes the language inside a room that says its own words again keeps what was typed there, and a choice in
 * another tab is heard at the next start: drawing anew would take away what somebody is writing.
 */
export const followChoice = (draw: () => void): (() => void) =>
  onChoiceHere((whole) => {
    const wants = lang();
    // With the file here the next word is already said in the new language.
    if (wants === 'en' || here.has(wants)) return void (speak() && whole && draw());
    void speakChosen().then((changed) => changed && whole && draw());
  });
