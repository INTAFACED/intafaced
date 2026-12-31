/** Whether this person asked for no movement: then one desk takes the other's place at once. */
export const calm = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
