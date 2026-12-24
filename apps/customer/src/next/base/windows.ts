/** Windows of our own beside this one, as a chart on a second screen. While one is open, prices go on being drawn behind it. */
export const beside = new Set<Window>();
const open = (): Window | undefined => [...beside].find((w) => !w.closed && !w.document.hidden);
/** Nobody sees any window of ours. */
export const unseen = (): boolean => typeof document !== 'undefined' && document.hidden && ![...beside].some((w) => !w.closed);
/** The window that still gets frames: a hidden one gets none, and its timers come once a second. */
export const seen = (): Window | undefined => (typeof document === 'undefined' ? undefined : document.hidden ? open() : window);
