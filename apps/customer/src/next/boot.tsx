import { createRoot } from 'react-dom/client';
import { openPlug } from './live';
import { pictures, rooms } from './rehearsal';
import './rehearsal/font.css';
import { Bare } from './testing/Bare';

/** Draws the new front in the page and starts its reads. What it returns takes both away again. */
export function open(): () => void {
  // The head script does this before the first paint; a dev server has no head script.
  document.documentElement.removeAttribute('data-look');
  document.getElementById('boot-frame')?.remove();
  const element = document.getElementById('root');
  if (!element) throw new Error('Customer root element is missing');
  element.dataset.rehearsal = `${Object.keys(rooms).length} rooms, ${Object.keys(pictures).length} pictures`;
  const { plug, stop } = openPlug();
  const root = createRoot(element);
  root.render(<Bare plug={plug} />);
  return () => {
    root.unmount();
    stop();
  };
}
