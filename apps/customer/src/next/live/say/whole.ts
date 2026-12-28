/** The one file with everything that reads a sentence or answers a question. Only `coming.ts` asks for it, and the page stands without it. */
import { learned } from './talk-both';

export { createSay } from '.';
export { readWait } from '../waits/read';
export { knows } from './talk-both';
export { find } from '../rest/help';
export { told, uncounted } from '../rest/told';
export * as said from '../markets/said';

/** What the model learned comes in a file of its own, from the app's own address like every other part of it. */
export async function learn(): Promise<void> {
  const answer = await fetch(new URL('./talk-net.bin', import.meta.url));
  if (!answer.ok) throw new Error(`The file of the model answered ${answer.status}`);
  learned(await answer.arrayBuffer());
}
