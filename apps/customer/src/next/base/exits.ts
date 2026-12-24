/**
 * What a stop or a target still makes, in one answer for every screen. Once a part was closed a person asks about what is left:
 * what was taken and what was already paid is theirs or gone, whatever the stop does. Until then it is the whole trade.
 */
import type { Dec, Exit, Preview } from '../plug.ts';

export const atExit = (e: Exit | null | undefined): Dec | null => e?.rest ?? e?.result ?? null;
export const atStop = (v: Preview | null | undefined): Dec | null => v?.restIfStop ?? v?.ifStop ?? null;
export const atTarget = (v: Preview | null | undefined): Dec | null => v?.restIfTarget ?? v?.ifTarget ?? null;
