/** The app's other language by its own name, where somebody stands who can't read this one yet: at the door and on an invitation. */
import { useSyncExternalStore, type JSX } from 'react';
import { choose, chosen, onChoice } from '../chosen.ts';
import './pick.css';

const now = (): 'en' | 'es' => chosen() ?? 'en';
export const useAppLanguage = (): 'en' | 'es' => useSyncExternalStore(onChoice, now, now);
export const NAMES = { en: 'English', es: 'Español' } as const;
export function PickLanguage(): JSX.Element {
  const other = useAppLanguage() === 'es' ? 'en' : 'es';
  return (
    <button type="button" className="app-language" lang={other} translate="no" onClick={() => choose(other)}>
      {NAMES[other]}
    </button>
  );
}
