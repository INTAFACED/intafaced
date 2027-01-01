/** All of it. A text that stands in two of these files says the same in both (`spanish.test.ts`). */
import door from './door.ts';

export const ALL: Readonly<Record<string, string>> = { ...door };
