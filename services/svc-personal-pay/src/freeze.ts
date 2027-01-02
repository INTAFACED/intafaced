import { Refusal, type Pause } from '@intafaced/feature-kit';
import type { App } from './app.js';
import type { HeldFor, PaymentRow } from './rows.js';

/** What a row says of its last try, when it was for one of these that nothing went out. */
export const FROZEN = 'frozen';
export const UNASKED = 'identity';
export const STOPPED = 'stopped';
/** It had been handed in, and since then the wallet isn't connected as it was. We don't hand it in again. */
export const WALLET = 'wallet' satisfies HeldFor;
/** Nobody could say whether it still is. */
export const WALLET_UNASKED = 'wallet_unasked';

export const frozen = () => new Refusal('personal_pay.frozen', 'Paused: you froze your account. Nothing was sent.');
const unknown = () =>
  new Refusal(
    'personal_pay.freeze_unknown',
    'We can’t check right now whether your account is frozen. Try again in a moment. However often you press, it goes out only once.',
  );

/** Nothing of it is refused for good: what is signed waits, and goes or runs out. */
const stopped = () => new Refusal('personal_pay.stopped', 'Payments are paused for everybody right now. Nothing was sent.');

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
/**
 * Has somebody outside carry out what a person said yes to. Whoever was told once may have done it, whatever became of their answer, so from then on they
 * are asked what became of it, and neither a freeze nor the hour changes that. Only where they never had it does the person's account decide again.
 * Where it can't go any more they end it, so that whoever pays needn't wait until their word stops counting.
 * Null: nothing is known yet, and nobody was told now.
 */
export async function tellOnce<Answer>(
  app: Pick<App, 'freeze' | 'stop' | 'log'>,
  one: {
    readonly row: { readonly owner: string; readonly signed_at: Date | null; readonly created_at: Date };
    /** After this nobody is told any more. In milliseconds. */
    readonly before: number;
    readonly wasTold: boolean;
    /** What became of it. It starts nothing. Null: they never had it, or it is still on its way to them. */
    readonly found: () => Promise<Answer | null>;
    /** Writes down that they are told now, before they are. */
    readonly tells: () => Promise<void>;
    readonly tell: () => Promise<Answer>;
    /** From here on they never do it, and say so for good. Where they did it already they say that. */
    readonly end: () => Promise<Answer>;
  },
): Promise<Answer | null> {
  const became = one.wasTold ? await one.found() : null;
  if (became !== null) return became;
  if (Date.now() >= one.before) return one.end();
  // Paused since they said yes: it never goes. While nobody can say, nothing goes and nothing is given up.
  const pause = await pauseNow(app, one.row.owner);
  if (pause !== null && isOverdue(pause, one.row.signed_at ?? one.row.created_at)) return one.end();
  if (pause === null || (await app.stop.stopped())) return null;
  if (!one.wasTold) await one.tells();
  return one.tell();
}
/** Without a new yes nothing of it goes, whoever still has the first signature. */
export const heldBack = (why: HeldFor = null) =>
  new Refusal(
    'personal_pay.held_back',
    why === 'wallet' ? walletGone : 'Not paid: your account was frozen. Nothing was sent. Open it again to pay it now.',
  );
export const walletGone = 'Not paid: the wallet was disconnected before it went out. Nothing was sent. Make a new payment.';
/**
 * So that nobody signs what wouldn't go out. What lets it out is asked again by whoever hands it in (`watch.ts`): they may freeze it in between.
 * `pays`: it pays somebody, so a stop for everybody holds it too. Dollars to a plain address, a card's own terms and what is paid already don't.
 */
export async function awake(app: App, id: string, { pays = true }: { readonly pays?: boolean } = {}): Promise<void> {
  const paused = await pausedNow(app, id);
  if (paused !== null) throw paused === FROZEN ? frozen() : unknown();
  if (pays && (await app.stop.stopped())) throw stopped();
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
  if (await app.stop.stopped())
    throw new Refusal(
      'personal_pay.stopped',
      'Payments are paused for everybody right now. Nothing was collected. The link stays as it is.',
    );
}
/** Whether it pays somebody. To a plain address they send what stays theirs, as far as we can know. */
export const paysSomebody = (p: Pick<PaymentRow, 'to_user'>): boolean => p.to_user !== null;
