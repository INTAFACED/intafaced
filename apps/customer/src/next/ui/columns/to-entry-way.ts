/** Where the offer to move a stop to the entry comes from. Few trades have one, so Home doesn't wait for it, and both Homes load it ahead (`base/way-out.ts`). */
import { extra } from './later.tsx';

export const ToEntry = extra<Parameters<typeof import('./to-entry.tsx').ToEntry>[0]>(() =>
  import('./to-entry.tsx').then((it) => it.ToEntry),
);
