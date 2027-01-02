/** What the app does for one person on this device. It is kept where today's pages keep it, so both say the same. */
import { tellWorkerAmounts } from '../../../features/notifications/screen/push-amounts';
import { currentPreferences, savePreferences } from '../../../shared/preferences';
import { pictureGone } from '../../base/film-picture';
import type { Live } from '../../plug';
import type { Answer, Settings } from '../../plug/person';
import { choose, chosen } from '../../speech/chosen';
import { cell } from '../cell';
import { done } from './parts';

/** The settings this front really follows. The others come when something here does what they say. */
type Mine = Pick<Settings, 'hideAmounts'>;

/**
 * The language is kept in `speech/chosen.ts`. This older field also says how numbers are written, and they look the same in every language, so that nobody
 * misreads 1.000: it stays English. Whoever picked Spanish in the app before keeps it.
 */
const before = currentPreferences().language;
if (before !== 'en') {
  if (before.startsWith('es') && chosen() === null) choose('es');
  savePreferences({ language: 'en' });
}

export function createSettings(): { now: Live<Mine>; set(change: Partial<Settings>): Answer } {
  const kept = (): Mine => ({ hideAmounts: currentPreferences().hideBalances }),
    now = cell<Mine>({ is: 'known', value: kept(), at: Date.now() }),
    look = (): void => {
      now.set({ is: 'known', value: kept(), at: Date.now() });
      void tellWorkerAmounts(!kept().hideAmounts);
    };
  look();
  // Another page of the app changed it.
  if (typeof window !== 'undefined') window.addEventListener('storage', look);
  return {
    now,
    set({ hideAmounts }) {
      if (hideAmounts !== undefined) {
        savePreferences({ hideBalances: hideAmounts });
        pictureGone();
      }
      look();
      return done(kept().hideAmounts ? 'Your amounts are hidden.' : 'Your amounts are shown.');
    },
  };
}
