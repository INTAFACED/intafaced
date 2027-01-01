/**
 * What our services keep about somebody's account, as one file for them. Each part is asked for as the person who is signed in, and the service behind it
 * answers for nobody else. A part that can't be read, one that is about another person, or another account at the end: then there is no file.
 */
import { IDENTITY_HANDLE_GET } from '@intafaced/contracts/identity-handle-procedures';
import { IDENTITY_LIST_PASSKEYS } from '@intafaced/contracts/identity-list-passkeys-procedures';
import { IDENTITY_LIST_SESSIONS } from '@intafaced/contracts/identity-list-sessions-procedures';
import { IDENTITY_SECURITY_LOG, SECURITY_LOG_MAX } from '@intafaced/contracts/identity-security-log-procedures';
import { IDENTITY_SIGNIN_METHODS } from '@intafaced/contracts/identity-signin-methods-procedures';
import { IDENTITY_TRUSTED_DEVICES_LIST } from '@intafaced/contracts/identity-trusted-devices-procedures';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import { NOTIFY_ALERTS } from '@intafaced/contracts/notify-notify-procedures';
import { SUPPORT_LIST_COMMENTS, SUPPORT_LIST_MINE } from '@intafaced/contracts/support-customer-procedures';
import type { ApiClient, ApiResult } from '../../../shared/api';
import { utcDay } from '../../../shared/time';
import type { Refused } from '../../plug';
import type { DataFile } from '../../plug/person';
import { linesOf } from './letters';

const LETTERS = 500,
  ALERTS = 100,
  PASSKEYS = 200,
  DEVICES = 200,
  /** So many pages of devices at most, should a page ever lead back to itself. */ PAGES = 50;
const UNREAD: Refused = {
  refused: 'next.data_unread',
  words: 'Part of your data can’t be read right now. Nothing was saved. Try again in a minute.',
};
const OTHER: Refused = { refused: 'next.other_account', words: 'Another account is open now. Nothing was saved.' };

/** One of the parts has no answer, so there is no file. */
class Unread extends Error {}
async function of<T>(answer: Promise<ApiResult<T>>): Promise<T> {
  const now = await answer;
  if (!now.ok) throw new Unread();
  return now.data;
}

async function devicesOf(api: ApiClient, me: string) {
  const all: object[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < PAGES; page++) {
    const now: ProcedureOutput<typeof IDENTITY_LIST_SESSIONS> = await of(
      api.call(
        IDENTITY_LIST_SESSIONS,
        { userId: me, limit: DEVICES, ...(cursor ? { cursor } : {}) },
        { accept: (row) => row.userId === me },
      ),
    );
    for (const { device, userAgent, ip, country, createdAt, lastUsedAt } of now.sessions)
      all.push({ device, browser: userAgent, address: ip, country, since: createdAt, lastUsed: lastUsedAt });
    cursor = now.nextCursor;
    if (cursor === null) return all;
  }
  throw new Unread();
}
async function lettersOf(api: ApiClient, me: string) {
  const all = await of(api.call(SUPPORT_LIST_MINE, { limit: LETTERS }, { accept: (rows) => rows.every((row) => row.userId === me) })),
    letters = [];
  for (const { id, category, subject, body, status, createdAt } of all) {
    const lines = await of(
      api.call(SUPPORT_LIST_COMMENTS, { ticketId: id, limit: LETTERS }, { accept: (rows) => rows.every((row) => row.ticketId === id) }),
    );
    letters.push({
      id,
      about: category,
      subject,
      words: body,
      status,
      writtenAt: createdAt,
      answers: linesOf(lines).map(({ by, words, at }) => ({
        by: by === 'you' ? 'you' : 'INTAFACED',
        words,
        at: new Date(at).toISOString(),
      })),
    });
  }
  return letters;
}

/** `who`: the person that is signed in, asked again once all of it is here. */
export async function myData(api: ApiClient, who: () => string | null, now = new Date()): Promise<DataFile | Refused> {
  const me = who();
  if (me === null) return OTHER;
  try {
    const [name, signIn, passkeys, signedIn, trusted, log, letters, alerts] = await Promise.all([
      of(api.call(IDENTITY_HANDLE_GET, undefined)),
      of(api.call(IDENTITY_SIGNIN_METHODS, {})),
      of(api.call(IDENTITY_LIST_PASSKEYS, { limit: PASSKEYS })),
      devicesOf(api, me),
      of(api.call(IDENTITY_TRUSTED_DEVICES_LIST, undefined)),
      of(api.call(IDENTITY_SECURITY_LOG, { limit: SECURITY_LOG_MAX })),
      lettersOf(api, me),
      of(api.call(NOTIFY_ALERTS, { limit: ALERTS }, { accept: ({ items }) => items.every((one) => one.userId === me) })),
    ]);
    if (who() !== me) return OTHER;
    const day = utcDay(now),
      file = {
        madeAt: now.toISOString(),
        account: { id: me, name: name.handle, othersFindYouByIt: name.discoverable },
        signIn: {
          password: signIn.password,
          email: signIn.emailCode.address,
          emailConfirmed: signIn.emailCode.proved,
          phone: signIn.phone,
          wallets: signIn.wallets,
          providers: signIn.providers,
          passkeys: passkeys.passkeys.map(({ label, createdAt, lastUsedAt }) => ({ label, createdAt, lastUsedAt })),
        },
        signedInNow: signedIn,
        devices: trusted.devices.map(({ label, firstSeenAt, lastSeenAt, trustedUntil }) => ({
          label,
          firstSeenAt,
          lastSeenAt,
          trustedUntil,
        })),
        signInsAndChanges: log.events,
        letters,
        priceAlerts: alerts.items.map(
          ({
            marketId,
            kind,
            condition,
            direction,
            targetPrice,
            name: called,
            message,
            status,
            frequency,
            createdAt,
            expiresAt,
            fireCount,
            lastFiredAt,
          }) => ({
            market: marketId,
            kind,
            condition,
            direction,
            price: targetPrice,
            name: called,
            message,
            status,
            frequency,
            createdAt,
            expiresAt,
            fired: fireCount,
            lastFiredAt,
          }),
        ),
        // A list that came back full can have more behind it, and the file says so.
        mayHaveMore: [
          ...(log.events.length >= SECURITY_LOG_MAX ? ['signInsAndChanges'] : []),
          ...(letters.length >= LETTERS || letters.some((one) => one.answers.length >= LETTERS) ? ['letters'] : []),
          ...(alerts.items.length >= ALERTS ? ['priceAlerts'] : []),
        ],
      };
    return { name: `intafaced-account-${day}.json`, type: 'application/json', text: `${JSON.stringify(file, null, 2)}\n` };
  } catch (error) {
    if (error instanceof Unread) return who() === me ? UNREAD : OTHER;
    throw error;
  }
}
