import { createRoot } from 'react-dom/client';

/** Draws the new front in the page. What it returns takes it away again. */
export function open(): () => void {
  // The head script does this before the first paint; a dev server has no head script.
  document.documentElement.removeAttribute('data-look');
  document.getElementById('boot-frame')?.remove();
  const element = document.getElementById('root');
  if (!element) throw new Error('Customer root element is missing');
  const root = createRoot(element);
  root.render(<main>INTAFACED</main>);
  return () => root.unmount();
}
