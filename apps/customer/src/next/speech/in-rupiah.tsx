/** Around the shop in rupiah: it speaks Indonesian where this device does, and only then loads it. What is typed there stays when the language changes. */
import { useEffect, useState, type JSX, type ReactNode } from 'react';
import { useLang } from './lang.ts';
import { ENGLISH, SpeechIs, type Speech } from './speech.ts';
import './speech.css';

let here: Speech | null = null;
const comes = async (): Promise<Speech> => (here ??= (await import('./indonesian.ts')).INDONESIAN);
export function InRupiah({ children }: { children: ReactNode }): JSX.Element | null {
  const wants = useLang() === 'id',
    [got, take] = useState(here),
    // A file that doesn't come leaves the till in English, and working.
    [lost, lose] = useState(false),
    waits = wants && !got && !lost,
    // Nobody reads English first. Whoever changes the language keeps their page until the other one is here.
    [isFirst] = useState(waits),
    speech = wants && got ? got : ENGLISH;
  useEffect(() => {
    if (!waits) return;
    let gone = false;
    comes().then(
      (it) => gone || take(it),
      () => gone || lose(true),
    );
    return () => void (gone = true);
  }, [waits]);
  if (waits && isFirst) return null;
  return (
    <SpeechIs.Provider value={speech}>
      <div className="speaks" lang={speech.lang === 'id' ? 'id' : undefined}>
        {children}
      </div>
    </SpeechIs.Provider>
  );
}
