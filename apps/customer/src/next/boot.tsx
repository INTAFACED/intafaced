import { createRoot } from 'react-dom/client';
import { start } from './live';
import { Bare } from './testing/Bare';

/** Draws the new front in the page and starts its reads. What it returns takes both away again. */
export function open(): () => void {
  // The head script does this before the first paint; a dev server has no head script.
  document.documentElement.removeAttribute('data-look');
  document.getElementById('boot-frame')?.remove();
  const element = document.getElementById('root');
  if (!element) throw new Error('Customer root element is missing');
  const stop = start();
  const root = createRoot(element);
  root.render(<Bare />);
  return () => {
    root.unmount();
    stop();
  };
}
