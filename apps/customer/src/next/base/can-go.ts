/** How much of a place a form offers to move: the whole bar, "All", and the figure beside its name. More can be typed, up to `Way.most`. */
import type { Dec } from '../plug.ts';
import type { Way } from '../plug/money.ts';

export const canGo = (way: Pick<Way, 'most' | 'spares'> | undefined): Dec | null => way?.spares ?? way?.most ?? null;
