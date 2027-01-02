/** The app's other languages, each by its own name, where somebody stands who can't read this one yet: at the door and on an invitation. */
import type { JSX } from 'react';
import { choose, isLang } from '../chosen.ts';
import type { Lang } from '../speech.ts';
import './pick.css';

/** What this page speaks now. Every page is drawn anew when it changes (`follow.ts`), so nothing has to listen. */
export const appLanguage = (): Lang => (isLang(document.documentElement.lang) ? document.documentElement.lang : 'en');
export const NAMES: Readonly<Record<Lang, string>> = { en: 'English', es: 'Español', id: 'Bahasa Indonesia' };
const ALL: readonly Lang[] = ['en', 'es', 'id'];
/** The one after it, where a single press goes through all of them. */
export const nextLanguage = (now: Lang): Lang => ALL[(ALL.indexOf(now) + 1) % ALL.length]!;
export function PickLanguage(): JSX.Element {
  const now = appLanguage();
  return (
    <div className="app-languages">
      {ALL.filter((one) => one !== now).map((one) => (
        <button key={one} type="button" className="app-language" lang={one} translate="no" onClick={() => choose(one, true)}>
          {NAMES[one]}
        </button>
      ))}
    </div>
  );
}
