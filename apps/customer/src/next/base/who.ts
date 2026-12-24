import type { Who } from '../plug.ts';

/**
 * What has to be read before the next step is pressed, such as our fee. A step that only opens or makes a wallet says it all in its name, and its button is
 * called by that name alone.
 */
export const whyFirst = (who: Pick<Who, 'blocked' | 'next'> | null | undefined): string | null =>
  who?.next && !who.next.wallet ? (who.blocked ?? null) : null;
