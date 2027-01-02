import { messageOf, type Pause } from '@intafaced/feature-kit';
import type { App, Room } from '../app.js';
import { settle } from '../domain/settle.js';
import { Refusal } from '../errors.js';
import { transact } from '../store/db.js';
import { accountsOf } from './desks.js';
import { frozen } from './promises.js';

/** Their own freeze, the security lock, or us. Null: nobody could say, and then nothing goes. */
async function pauseOf(app: App, { freeze }: Room, account: string): Promise<Pause | null> {
  try {
    return await freeze.paused(account);
  } catch (err) {
    app.log.warn({ err: messageOf(err).slice(0, 300) }, 'nobody could say whether an account is frozen');
    return null;
  }
}

/** So that nobody signs what wouldn't go out. What sends it asks again: they may freeze it in between. */
export async function awake(app: App, room: Room, account: string): Promise<void> {
  const pause = await pauseOf(app, room, account);
  if (pause === null)
    throw new Refusal(
      'payout_desk.freeze_unknown',
      'We can’t check right now whether your account is frozen. Nothing was sent. Try again in a moment.',
    );
  if (pause.now) throw frozen();
  if (await room.stop.stopped()) throw new Refusal('payout_desk.stopped', 'Payments are paused for everybody right now. Nothing was sent.');
}

/** What a person signed before their account was frozen, or before that ended, never goes by itself: whoever got in may have signed it. */
const isOverdue = ({ now, changedAt }: Pause, signedAt: Date): boolean => now || (changedAt !== null && changedAt >= signedAt);

interface Signed {
  readonly payoutId: string;
  readonly version: number;
  readonly firmId: string;
}
/**
 * Whether this version may still go out, asked right before every time it is sent. `frozen`: somebody who signed it has frozen their account since. Then it is
 * withdrawn, and the same list goes on only as a new version with new signatures. `waits`: nobody could say, or payments are stopped for everybody.
 */
export async function mayGo(app: App, room: Room, signed: Signed): Promise<'yes' | 'waits' | 'frozen'> {
  const signers = await signersAwake(app, room, signed);
  if (signers === 'frozen') await takeBack(app, signed);
  if (signers !== 'yes') return signers;
  if (await room.stop.stopped()) return 'waits';
  return (await room.promises.holds(signed.payoutId, signed.version)) ? 'yes' : 'waits';
}

/** Everybody who signed this version so far, each by the moment they did. */
async function signersAwake(app: App, room: Room, { payoutId, version, firmId }: Signed): Promise<'yes' | 'waits' | 'frozen'> {
  const { owner, second } = await accountsOf(app.sql, firmId);
  const given = await app.sql<{ role: string; created_at: Date }[]>`
    SELECT role, created_at FROM approvals WHERE payout_id = ${payoutId} AND version = ${version}`;
  let all: 'yes' | 'waits' = 'yes';
  for (const { role, created_at: signedAt } of given) {
    const account = role === 'second' ? second : owner;
    const pause = account === null ? null : await pauseOf(app, room, account);
    if (pause !== null && isOverdue(pause, signedAt)) return 'frozen';
    if (pause === null) all = 'waits';
  }
  return all;
}

/** As if its owner had withdrawn it. What is in a block already stays there: the network has the last word. */
async function takeBack(app: App, { payoutId, version }: Signed): Promise<void> {
  await transact(app.sql, async (tx) => {
    const [stopped] = await tx`
      UPDATE payouts SET withdrawn_at = now(), stopped_by = 'frozen' WHERE id = ${payoutId} AND version = ${version} AND withdrawn_at IS NULL
        AND state IN ('awaiting_approval', 'approved', 'sending') RETURNING id`;
    if (stopped) await settle(app, tx, { ids: [payoutId], atOnce: true });
  });
}

/** Before somebody adds their signature to what another one signed. */
export async function stillGood(app: App, room: Room, signed: Signed): Promise<void> {
  const signers = await signersAwake(app, room, signed);
  if (signers === 'waits')
    throw new Refusal('payout_desk.freeze_unknown', 'We can’t check this payout right now. Nothing was sent. Try again in a moment.');
  if (signers === 'yes') return;
  await takeBack(app, signed);
  throw new Refusal('payout_desk.not_possible_now', 'This payout was stopped. It needs approval again.');
}
