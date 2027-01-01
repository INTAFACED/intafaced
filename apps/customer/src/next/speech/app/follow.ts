/** The whole app in the language that was chosen, and in the browser's own where nobody chose. English needs nothing for it, and Spanish comes as one file of its own. */
import { onChoiceHere } from '../chosen.ts';
import { lang } from '../lang.ts';

type Spanish = typeof import('./spanish/index.ts');
let speaks: 'en' | 'es' = 'en',
  spanish: Spanish | null = null;
/** True: it speaks another language from now on. */
function speak(): boolean {
  const wants = lang();
  if (!spanish || wants === speaks) return false;
  if (wants === 'es') spanish.speakSpanish();
  else spanish.speakEnglish();
  speaks = wants;
  return true;
}
/** Before the first page is drawn. A file that doesn't come leaves the app in the language it has. */
export async function speakChosen(): Promise<boolean> {
  if (lang() === speaks) return false;
  spanish ??= await import('./spanish/index.ts').catch(() => null);
  return speak();
}
/**
 * `draw`: every page says its words again. Who changes the language inside a room that says its own words again keeps what was typed there, and a choice in
 * another tab is heard at the next start: drawing anew would take away what somebody is writing.
 */
export const followChoice = (draw: () => void): (() => void) =>
  onChoiceHere((whole) => {
    // With the file here the next word is already said in the new language.
    if (spanish) return void (speak() && whole && draw());
    void speakChosen().then((changed) => changed && whole && draw());
  });
