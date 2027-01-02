import type { JSX } from 'react';
import { choose } from './lang.ts';
import { useSpeech } from './speech.ts';
import './speech.css';

const NAME = { en: 'English', es: 'Español', id: 'Bahasa Indonesia' } as const;
/** The other language, by its own name: the shop in dollars has Spanish beside its English, and the one in rupiah Indonesian. */
export function SpeechSwitch({ has = 'es' }: { has?: 'es' | 'id' }): JSX.Element {
  const other = useSpeech().lang === has ? 'en' : has;
  return (
    <button type="button" className="speech-switch" lang={other} onClick={() => choose(other)}>
      {NAME[other]}
    </button>
  );
}
