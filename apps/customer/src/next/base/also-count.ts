/** How many of something are theirs. The sentences about them are in `also-said.ts`. */
import type { AlsoRun } from '../plug/also.ts';

type Kind = Pick<AlsoRun, 'what'>;
/** "1 idea", "2 ideas and 1 copied trader". */
export function countOf(
  runs: readonly Kind[],
  one: (n: number, kind: string) => string = (n, kind) => `${n} ${kind}${n === 1 ? '' : 's'}`,
): string {
  const copies = runs.filter(({ what }) => what === 'copy').length;
  const ideas = runs.length - copies;
  return [...(ideas ? [one(ideas, 'idea')] : []), ...(copies ? [one(copies, 'copied trader')] : [])].join(' and ');
}
/** "your idea", "your 2 ideas and your copied trader". */
export const yoursOf = (runs: readonly Kind[]): string => countOf(runs, (n, kind) => (n === 1 ? `your ${kind}` : `your ${n} ${kind}s`));
