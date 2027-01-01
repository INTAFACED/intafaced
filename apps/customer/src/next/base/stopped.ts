/** What a page says before anybody has pressed anything, once they stopped payments from their wallet, and where they let them go again. */
import type { Visit } from './house.ts';

export const FROZEN = 'Your account is frozen, so nothing goes out.';
export const STOPPED = 'You stopped payments, so nothing goes out.';
/** Not theirs: nobody can pay, and nobody here can let it go again. */
export const HALTED = 'Payments are paused for everybody right now.';
/** To the page with the one press that does it. Nothing is turned on by coming here. */
export const letThemGo = (leave: ((to: Visit) => void) | undefined): { words: string; start: () => Promise<void> } | undefined =>
  leave && { words: 'Let them go again', start: async () => leave({ room: 'more', part: 'limits' }) };
