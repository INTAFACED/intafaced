import type { Shape } from './drawings.ts';
import { Slot } from './loop.ts';

export type ForAll = 'hide' | 'show' | 'lock' | 'unlock' | 'remove';
/** What somebody named in Search, for the chart in that box: a tool, or something for all that is drawn there. */
export const drawAsked = new Slot<{ readonly box: string; readonly ask: { readonly tool: Shape } | { readonly all: ForAll } } | null>(null);
