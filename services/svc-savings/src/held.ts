import { messageOf, type Held } from '@intafaced/feature-kit';
import type { App } from './app.js';

/** `held`: why nothing moves by itself now. Null: it may. `ended`: when the last pause was over, while there is none. */
interface Paused {
  readonly held: Held | null;
  readonly ended: Date | null;
}
export async function pauseOf(app: App, userId: string): Promise<Paused> {
  try {
    const { now, changedAt } = await app.freeze.paused(userId);
    return now ? { held: 'frozen', ended: null } : { held: null, ended: changedAt };
  } catch (err) {
    app.log.warn({ err: messageOf(err) }, 'nobody could say whether an account is frozen, so nothing moves by itself for it');
    return { held: 'unanswered', ended: null };
  }
}
/** Whether their account is frozen now, by themselves or by us. The answer is never kept. What moves by itself asks `stillFor`, which also waits after it. */
export const heldFor = async (app: App, userId: string): Promise<Held | null> => (await pauseOf(app, userId)).held;
