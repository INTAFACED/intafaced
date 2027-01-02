import type { Shape } from './drawings.ts';
import { Slot } from './loop.ts';

/** A tool somebody named in Search, for the chart in that box. */
export const drawAsked = new Slot<{ readonly box: string; readonly tool: Shape } | null>(null);
