import type { JSX } from 'react';
import { choose } from './lang.ts';
import { useSpeech } from './speech.ts';
import './speech.css';

/** The other language, by its own name. */
export function SpeechSwitch(): JSX.Element {
  const other = useSpeech().lang === 'es' ? 'en' : 'es';
  return (
    <button type="button" className="speech-switch" lang={other} onClick={() => choose(other)}>
      {other === 'es' ? 'Español' : 'English'}
    </button>
  );
}
