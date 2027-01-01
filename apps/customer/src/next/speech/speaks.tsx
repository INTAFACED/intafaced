/** Gives what stands in it the language of this device. Only the screens of the dollar shop load it, and its Spanish with it. */
import type { JSX, ReactNode } from 'react';
import { choose, useLang } from './lang.ts';
import { ENGLISH, SpeechIs, useSpeech, type Speech } from './speech.ts';
import { SPANISH } from './spanish.ts';
import './speech.css';

export const useOwnSpeech = (): Speech => (useLang() === 'es' ? SPANISH : ENGLISH);
/** The app around it stays English, so a screen reader is told where the language changes. */
export function Speaks({ children, off }: { children: ReactNode; /** This one thing isn't the shop's. */ off?: boolean }): JSX.Element {
  const own = useOwnSpeech(),
    speech = off ? ENGLISH : own;
  return (
    <SpeechIs.Provider value={speech}>
      <div className="speaks" lang={speech.lang}>
        {children}
      </div>
    </SpeechIs.Provider>
  );
}
/** The other language, by its own name. */
export function SpeechSwitch(): JSX.Element {
  const other = useSpeech().lang === 'es' ? 'en' : 'es';
  return (
    <button type="button" className="speech-switch" lang={other} onClick={() => choose(other)}>
      {other === 'es' ? 'Español' : 'English'}
    </button>
  );
}
