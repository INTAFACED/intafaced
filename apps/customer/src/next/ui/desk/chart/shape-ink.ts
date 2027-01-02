/** The colours of a drawing, and words that stand clear on a chart. What draws the shapes themselves comes later (`shapes.ts`). */
import { face, plotInk as ink } from '../look/chart.ts';
import { isAnchor } from './anchors.ts';
import type { Drawing } from './drawings.ts';

/** Words of a drawing that stand clear of everything that crosses them: `x` is their left end, `y` their middle. */
export interface Word {
  text: string;
  x: number;
  y: number;
  wide: number;
  ink: string;
}
const inks: Record<string, string> = { sand: ink.sand, sky: ink.sky, lilac: ink.lilac, sea: ink.sea, rose: ink.rose, pale: ink.pale };
export const shapeInk = (d: Drawing): string => inks[d.ink ?? (isAnchor(d) ? 'lilac' : 'pale')] ?? ink.pale;
export function drawWord(c: CanvasRenderingContext2D, w: Word): void {
  c.font = face(450);
  c.textAlign = 'left';
  c.fillStyle = w.ink;
  c.fillText(w.text, w.x, w.y);
}
/** What this sheet has behind the word steps back, by `much` of its strength. */
export function makeRoom(c: CanvasRenderingContext2D, w: Word, much: number): void {
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.fillStyle = `rgba(0,0,0,${much})`;
  c.beginPath();
  c.roundRect(w.x - 4, w.y - 7, w.wide + 8, 14, 3);
  c.fill();
  c.restore();
}
