import { Refusal, type Pause } from '@intafaced/feature-kit';
import type { App } from './app.js';

/** What a row says of its last try, when it was for one of these that nothing went out. */
export const FROZEN = 'frozen';
export const UNASKED = 'identity';

export const frozen = () => new Refusal('personal_pay.frozen', 'Paused: you froze your account. Nothing was sent.');
const unknown = () =>
  new Refusal(
    'personal_pay.freeze_unknown',
    'We can’t check right now whether your account is frozen. Try again in a moment. However often you press, it goes out only once.',
  );

/** Their own freeze, the security lock, or us. Null: nobody could say. */
export async function pauseNow({ freeze, log }: Pick<App, 'freeze' | 'log'>, id: string): Promise<Pause | null> {
  try {
    return await freeze.paused(id);
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, 'nobody could say whether an account is frozen');
    return null;
  }
}
/** Only a clear no from svc-identity lets anything out. */
export async function pausedNow(app: Pick<App, 'freeze' | 'log'>, id: string): Promise<typeof FROZEN | typeof UNASKED | null> {
  const pause = await pauseNow(app, id);
  return pause === null ? UNASKED : pause.now ? FROZEN : null;
}
/** What fell due in a freeze, or before one ended, never goes by itself afterwards: whoever got in may have signed it. */
export const isOverdue = ({ now, changedAt }: Pause, due: Date): boolean => now || (changedAt !== null && changedAt >= due);
/** Whether somebody outside may still be asked to carry out what they said yes to then: not once it was paused since, and not while nobody can say. */
export async function mayStillGo(app: Pick<App, 'freeze' | 'log'>, owner: string, yes: Date): Promise<boolean> {
  const pause = await pauseNow(app, owner);
  return pause !== null && !isOverdue(pause, yes);
}
/** Without a new yes nothing of it goes, whoever still has the first signature. */
export const heldBack = () =>
  new Refusal('personal_pay.held_back', 'Not paid: your account was frozen. Nothing was sent. Open it again to pay it now.');
/** So that nobody signs what wouldn't go out. What lets it out is asked again by whoever hands it in (`watch.ts`): they may freeze it in between. */
export async function awake(app: App, id: string): Promise<void> {
  const paused = await pausedNow(app, id);
  if (paused !== null) throw paused === FROZEN ? frozen() : unknown();
}
/** Of somebody else's account nobody hears more than this. */
export async function linkAwake(app: App, owner: string): Promise<void> {
  const paused = await pausedNow(app, owner);
  if (paused === FROZEN)
    throw new Refusal('personal_pay.link_paused', 'This link is paused right now. Nothing was collected. Try it again later.');
  if (paused !== null)
    throw new Refusal(
      'personal_pay.freeze_unknown',
      'We can’t check right now whether this can be collected. Nothing was collected. Try again in a moment.',
    );
}
