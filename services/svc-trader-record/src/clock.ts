/** Milliseconds that only go forward, whatever is done to the clock of this computer. For how long ago something was, never for when. */
export const ticks = (): number => performance.now();
