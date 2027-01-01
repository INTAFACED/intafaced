/** The app's other language by its own name, where somebody stands who can't read this one yet: at the door and on an invitation. */
import type { JSX } from 'react';
import { choose } from '../chosen.ts';
import './pick.css';

/** What this page speaks now. Every page is drawn anew when it changes (`follow.ts`), so nothing has to listen. */
export const appLanguage = (): 'en' | 'es' => (document.documentElement.lang === 'es' ? 'es' : 'en');
export const NAMES = { en: 'English', es: 'Español' } as const;
export function PickLanguage(): JSX.Element {
  const other = appLanguage() === 'es' ? 'en' : 'es';
  return (
    <button type="button" className="app-language" lang={other} translate="no" onClick={() => choose(other, true)}>
      {NAMES[other]}
    </button>
  );
}
