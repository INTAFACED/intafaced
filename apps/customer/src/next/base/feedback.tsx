/** The place of the beta's Feedback button. Only the page around the app puts anything behind it: where that page doesn't say so, there is none. */
import type { JSX } from 'react';

const taken = typeof document !== 'undefined' && document.documentElement.dataset['feedback'] !== undefined;
/** Neither takes room in the button. The glass draws itself with both pseudo-elements, so these two have elements of their own. */
const over = { position: 'absolute' } as const;
export const Feedback = (): JSX.Element | null =>
  taken ? (
    <button type="button" className="feedback" data-tell="">
      Feedback
      {/* What a finger gets beyond what it sees, and the dot that says we wrote (beta-tell-page.js draws it). */}
      <i className="reach" style={over} />
      <i data-news="" style={over} />
    </button>
  ) : null;
