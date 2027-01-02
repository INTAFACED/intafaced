/** The chart's studies with the lines somebody wrote. Whoever imports this can read those from the first moment on. */
import { ownStudy } from '@intafaced/conditions/own-line';
import { ownReads } from './studies.ts';

ownReads.by(ownStudy);
export * from './studies.ts';
export { ownLine } from '@intafaced/conditions/own-line';
