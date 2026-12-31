import { Refusal } from '@intafaced/feature-kit';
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

/** Only a clear no from svc-identity lets anything out. */
export async function pausedNow({ freeze, log }: Pick<App, 'freeze' | 'log'>, id: string): Promise<typeof FROZEN | typeof UNASKED | null> {
  try {
    return (await freeze.frozen(id)) ? FROZEN : null;
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, 'nobody could say whether an account is frozen');
    return UNASKED;
  }
}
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
