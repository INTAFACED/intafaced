import { createRoot } from 'react-dom/client';
import { openPlug } from './live';
import { Bare } from './testing/Bare';

// REHEARSAL: a change to the new front alone, to see which walks it waits for and how long.
/** Draws the new front in the page and starts its reads. What it returns takes both away again. */
export function open(): () => void {
  // The head script does this before the first paint; a dev server has no head script.
  document.documentElement.removeAttribute('data-look');
  document.getElementById('boot-frame')?.remove();
  const element = document.getElementById('root');
  if (!element) throw new Error('Customer root element is missing');
  const { plug, stop } = openPlug();
  const root = createRoot(element);
  root.render(<Bare plug={plug} />);
  return () => {
    root.unmount();
    stop();
  };
}
