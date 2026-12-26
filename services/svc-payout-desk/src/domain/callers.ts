import { createHmac } from 'node:crypto';
import type { App } from '../app.js';
import { Refusal } from '../errors.js';
import { one, transact, type Db } from '../store/db.js';
import { sure } from '@intafaced/feature-kit';

export interface CallerLimits {
  /** Requests to sign in, whether they succeed or not: some of them make us ask the node. And as many approvals that are wrong. */
  readonly signInRequestsPerHour: number;
  /** Each new desk can spend our network fees, up to the limit per firm. */
  readonly newDesksPerDay: number;
}

const TOO_MANY = {
  sign_in: () => new Refusal('payout_desk.too_many_sign_ins', 'There were too many sign-ins from here in the last hour. Try again later.'),
  new_desk: () =>
    new Refusal('payout_desk.too_many_new_desks', 'Too many new desks were opened from here in the last day. Try again tomorrow.'),
  approval: () =>
    new Refusal('payout_desk.too_many_wrong_approvals', 'There were too many wrong approvals from here in the last hour. Try again later.'),
};

/** The same for one caller for as long as the server's secret stays, and nothing that leads back to their address. */
const markOf = (app: App, caller: string): string => createHmac('sha256', app.settings.secret).update(`caller:${caller}`).digest('hex');

/**
 * Counts one more of these for this caller, or refuses. In the database, so that it holds after a restart and for several servers. Two at the
 * same moment go through here one after the other, and what is older than a day is gone.
 */
export async function countCaller(app: App, { tx, caller, what }: { tx: Db; caller: string; what: 'sign_in' | 'new_desk' }): Promise<void> {
  const mark = markOf(app, caller);
  const { signInRequestsPerHour, newDesksPerDay } = app.settings.callerLimits;
  const [most, hours] = what === 'new_desk' ? [newDesksPerDay, 24] : [signInRequestsPerHour, 1];
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${mark}, 0))`;
  await tx`DELETE FROM caller_marks WHERE at < now() - interval '1 day'`;
  const [seen] = await tx<{ n: number }[]>`
    SELECT count(*)::int AS n FROM caller_marks WHERE caller = ${mark} AND what = ${what} AND at > now() - ${hours} * interval '1 hour'`;
  if (sure(seen).n >= most) throw TOO_MANY[what]();
  await tx`INSERT INTO caller_marks (caller, what) VALUES (${mark}, ${what})`;
}

/** These say that the approval itself was wrong. Anything else can happen to somebody honest, a node that does not answer above all. */
const WRONG = new Set(['payout_desk.signature_invalid', 'payout_desk.not_an_approver']);
/** One that is being checked takes a place for as long as that can take. After that its server is gone. */
const CHECK_SECONDS = 60;
const WAIT_MS = 50;
const MOST_WAITS = 200;

/** A place for one approval while it is checked. Null when all are taken by others that may still turn out to be good. */
async function placeFor(app: App, tx: Db, caller: string): Promise<string | null> {
  const mark = markOf(app, caller);
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${mark}, 0))`;
  await tx`DELETE FROM caller_marks WHERE at < now() - interval '1 day'`;
  const [seen] = await tx<{ wrong: number; open: number }[]>`
    SELECT count(*) FILTER (WHERE what = 'approval')::int AS wrong, count(*) FILTER (WHERE what = 'approval_open')::int AS open
    FROM caller_marks WHERE caller = ${mark}
      AND (what = 'approval' AND at > now() - interval '1 hour' OR what = 'approval_open' AND at > now() - ${CHECK_SECONDS} * interval '1 second')`;
  const most = app.settings.callerLimits.signInRequestsPerHour;
  if (sure(seen).wrong >= most) throw TOO_MANY.approval();
  if (sure(seen).wrong + sure(seen).open >= most) return null;
  const rows = await tx<{ id: string }[]>`INSERT INTO caller_marks (caller, what) VALUES (${mark}, 'approval_open') RETURNING id::text`;
  return one(rows, 'mark').id;
}

/**
 * Wrong approvals count, and good ones do not: a whole office behind one address can go on approving. Each takes a place before it is checked
 * and gives it back when it was good, so that a hundred wrong ones at the same moment do not all get through. When all places are taken by
 * others that are being checked, it waits for one: nobody is called wrong who was not.
 */
export async function countWrong<T>(app: App, caller: string, work: () => Promise<T>): Promise<T> {
  let id = await transact(app.sql, (tx) => placeFor(app, tx, caller));
  for (let left = MOST_WAITS; id === null; left--) {
    if (left === 0)
      throw new Refusal('payout_desk.too_many_at_once', 'Many approvals from here are being checked right now. Try again in a moment.');
    await new Promise((resolve) => setTimeout(resolve, WAIT_MS));
    id = await transact(app.sql, (tx) => placeFor(app, tx, caller));
  }
  const giveBack = () => app.sql`DELETE FROM caller_marks WHERE id = ${id}`;
  try {
    const done = await work();
    await giveBack();
    return done;
  } catch (err) {
    if (err instanceof Refusal && WRONG.has(err.code)) await app.sql`UPDATE caller_marks SET what = 'approval' WHERE id = ${id}`;
    else await giveBack().catch(() => undefined);
    throw err;
  }
}
