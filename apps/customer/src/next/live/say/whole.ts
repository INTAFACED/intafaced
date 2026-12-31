/** The one file with everything that reads a sentence or answers a question. Only `coming.ts` asks for it, and the page stands without it. */
export { createSay } from '.';
export { readThen, readWait } from '../waits/read';
export { toKeep } from '../waits/keep';
export { find } from '../rest/help';
export { told, uncounted } from '../rest/told';
export * as said from '../markets/said';
