/** The whole app in the language that was chosen. English needs nothing for it, and Spanish comes as one file of its own. */
import { chosen, onChoiceHere } from '../chosen.ts';

let speaks: 'en' | 'es' = 'en';
/** Before the first page is drawn, and after each choice. A file that doesn't come leaves the app in the language it has. True: it changed. */
export async function speakChosen(): Promise<boolean> {
  const wants = chosen() ?? 'en';
  if (wants === speaks) return false;
  const spanish = await import('./spanish/index.ts').catch(() => null),
    now = chosen() ?? 'en';
  if (!spanish || now === speaks) return false;
  if (now === 'es') spanish.speakSpanish();
  else spanish.speakEnglish();
  speaks = now;
  return true;
}
/**
 * `draw`: every page says its words again. A choice in another tab is heard at the next start: drawing anew would take away what somebody is writing here.
 */
export const followChoice = (draw: () => void): (() => void) => onChoiceHere(() => void speakChosen().then((changed) => changed && draw()));
