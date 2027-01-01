/** What only the chart draws with. The same room as `ink`; a canvas can't read a CSS variable. */
import { ink } from './ink';

export const plotInk: Record<
  keyof typeof ink | 'ground' | 'onLast' | 'lifted' | 'hair' | 'sand' | 'sky' | 'lilac' | 'sea' | 'rose' | 'pale',
  string
> = {
  ...ink,
  ground: '#121415',
  onLast: '#0b0f0e',
  lifted: '#2c3236',
  hair: '#ddece914',
  sand: '#ddbf81',
  sky: '#8fbcf4',
  lilac: '#c3a5f2',
  sea: '#74cfc8',
  rose: '#f0a3bd',
  pale: '#c9d3d8',
};
/** The axis face at another weight or size. */
let family = 'Inter',
  width = '',
  round = 4;
export const setFace = (name: string, stretch = '', corners = 4): void => {
  family = name;
  width = stretch;
  round = corners;
};
/** What `setFace` was last told, for whoever borrows the chart and gives it back. */
export const faceIs = (): readonly [name: string, stretch: string, corners: number] => [family, width, round];
/** The corner of a label on the chart. */
export const corner = (): number => round;
export const face = (weight: number, size = 11): string => `${width} ${weight} ${size}px "${family}", sans-serif`;
/** A late frame can put an animation outside its expected range. Transparent
 * inks must remain translucent even if the requested opacity exceeds one. */
export function thin(color: string, share: number): string {
  const limit = color.length === 9 ? Number.parseInt(color.slice(7), 16) : 255;
  const alpha = Math.min(limit, Math.round(Math.max(0, share) * 255));
  return color.slice(0, 7) + alpha.toString(16).padStart(2, '0');
}
