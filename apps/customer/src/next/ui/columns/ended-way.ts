/** Where the card of an idea that ended by itself comes from. Few have one, so Home doesn't wait for it, and both Homes load it ahead (`base/way-out.ts`). */
import { extra } from './later.tsx';

export const EndedIdeas = extra<Parameters<typeof import('./ended-idea.tsx').EndedIdeas>[0]>(() =>
  import('./ended-idea.tsx').then((it) => it.EndedIdeas),
);
