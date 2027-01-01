/** The place of the beta's Feedback button. Only the page around the app puts anything behind it: where that page doesn't say so, there is none. */
import type { JSX } from 'react';

const taken = typeof document !== 'undefined' && document.documentElement.dataset['feedback'] !== undefined;
export const Feedback = (): JSX.Element | null =>
  taken ? (
    <button type="button" className="feedback" data-tell="">
      Feedback
    </button>
  ) : null;
