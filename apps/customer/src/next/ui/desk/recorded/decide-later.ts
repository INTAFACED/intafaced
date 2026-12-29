import { later } from '../../columns/later.tsx';

/** Only a recorded hour shows these, so they come together with its prices (`Times.tsx`) and not with every desk. */
export const Decide = later<object>(() => import('./Decide').then((m) => m.Decide));
