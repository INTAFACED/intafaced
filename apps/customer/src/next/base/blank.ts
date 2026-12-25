/** A PC that wakes up, or whose graphics start anew, gives every canvas back empty, and nothing on it comes back by itself. */
import { useEffect, useState, type RefObject } from 'react';

/** `draw` is called whenever this canvas came back empty. What it returns ends that. */
export function onBlank(canvas: HTMLCanvasElement, draw: () => void): () => void {
  canvas.addEventListener('contextrestored', draw);
  return () => canvas.removeEventListener('contextrestored', draw);
}
/** Another number whenever the canvas came back empty: for a picture that is drawn when something it depends on changes. */
export function useBlank(canvas: RefObject<HTMLCanvasElement | null>): number {
  const [times, setTimes] = useState(0);
  useEffect(() => (canvas.current ? onBlank(canvas.current, () => setTimes((n) => n + 1)) : undefined), [canvas]);
  return times;
}
