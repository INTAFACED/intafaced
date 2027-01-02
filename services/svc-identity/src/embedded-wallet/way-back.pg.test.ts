// What this catches: a code mailed before the wait is over, a wait that nobody is told of or can stop, one person's recovery in another one's hands, and a code
// that somebody can have sent without us.
import { readFileSync, readdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { ProviderUnavailableError, type WalletAtProvider, type WalletCodes } from './turnkey.js';
import { parseWalletRecoveryWait, walletWayBack } from './way-back.js';

function testDatabaseUrl(): string {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (!raw) return 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
  const url = new URL(raw);
  if (!url.pathname.replace(/^\//, '').endsWith('_test')) url.pathname = '/intafaced_test';
  return url.toString();
}
const TEST_URL = testDatabaseUrl();
if (!(await postgresAvailable(TEST_URL))) throw new Error('postgres unavailable');
const drizzleDir = join(dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const db: TestDb = await createTestDb({
  service: 'identity_wallet_way_back',
  url: TEST_URL,
  migrations: readdirSync(drizzleDir)
    .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
    .sort()
    .map((file) => readFileSync(join(drizzleDir, file), 'utf8'))
    .map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
});
const { sql } = db;
afterAll(() => db.drop());

const MAIL = 'owner@mail.test';
const CODE = 'the right one';
const wallets = new Map<string, WalletAtProvider>();
const sent: string[] = [];
const at = { openDoor: false, down: false, during: null as (() => Promise<unknown>) | null };
const provider: WalletCodes = {
  async walletOf(ownerRef) {
    if (at.down) throw new ProviderUnavailableError('is away');
    return wallets.get(ownerRef) ?? null;
  },
  onlyWeSend: async () => !at.openDoor,
  async sendCode(email) {
    sent.push(email);
    await at.during?.();
    return { otpId: `otp-${sent.length}`, target: 'its key' };
  },
  async proofOf({ otpId, sealed }) {
    await at.during?.();
    return sealed === `${otpId} ${CODE}` ? 'the proof' : null;
  },
};
const desk = (waitSeconds: number | undefined = 3600) => walletWayBack({ sql, provider, waitSeconds, now: () => new Date() });
const ways = desk();

let n = 0;
async function person(email: string | null = MAIL): Promise<string> {
  n += 1;
  const [row] = await sql<{ id: string }[]>`
    INSERT INTO users (handle, email, email_verified_at, password_hash) VALUES (${`wb${process.pid}x${n}`}, ${`${n}-${MAIL}`}, now(), 'TEST') RETURNING id`;
  const id = row!.id;
  wallets.set(id, { organizationId: `org-${n}`, ownerId: `owner-${n}`, email, passkeys: [{ id: 'old', credentialId: 'b2xk' }] });
  return id;
}
const refusal = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => 'it went',
    (err: unknown) => (err as { code?: unknown }).code,
  );
const due = (id: string) =>
  sql`UPDATE wallet_recoveries SET waiting_since = waiting_since - interval '2 hours', due_at = due_at - interval '2 hours',
      ends_at = ends_at - interval '2 hours' WHERE user_id = ${id} AND state = 'waiting'`;
const told = async (id: string): Promise<string[]> =>
  (await sql<{ change: string }[]>`SELECT change FROM security_factor_events WHERE user_id = ${id} ORDER BY created_at, id`).map(
    (x) => x.change,
  );
const mails = async (id: string): Promise<string[]> =>
  (await sql<{ detail: string }[]>`SELECT detail FROM mail_outbox WHERE user_id = ${id} ORDER BY created_at, id`).map((x) => x.detail);
beforeEach(() => {
  sent.length = 0;
  Object.assign(at, { openDoor: false, down: false, during: null });
});

describe('the way back into a wallet whose passkey is lost', () => {
  it('has no code mailed before the wait is over, and tells its owner at the beginning and before anybody gets in', async () => {
    const id = await person();
    const begun = await ways.start(id);
    expect(begun.isDue).toBe(false);
    expect(await ways.start(id), 'asked again it is the same one').toEqual(begun);
    expect([await told(id), await mails(id)]).toEqual([['wallet_recovery_started'], ['wallet_recovery_started']]);
    expect(await refusal(ways.code(id))).toBe('identity.wallet_recovery_waits');
    expect(await refusal(ways.prove(id, `otp-1 ${CODE}`))).toBe('identity.wallet_recovery_waits');
    expect(sent).toEqual([]);

    await due(id);
    expect(await ways.code(id)).toEqual({ target: 'its key', sentTo: expect.not.stringContaining('owner') });
    expect(sent).toEqual([MAIL]);
    expect(await refusal(ways.prove(id, 'otp-1 a wrong one'))).toBe('identity.wallet_recovery_code');
    expect(await told(id)).toEqual(['wallet_recovery_started']);
    expect(await ways.prove(id, `otp-1 ${CODE}`)).toBe('the proof');
    expect(await told(id)).toEqual(['wallet_recovery_started', 'wallet_recovery_done']);

    expect(await refusal(ways.done(id, 'bmV3')), 'it isn’t there').toBe('identity.wallet_recovery_over');
    wallets.set(id, { ...wallets.get(id)!, passkeys: [{ id: 'new', credentialId: 'bmV3' }] });
    expect(await ways.done(id, 'bmV3')).toBe(1);
    expect(await ways.running(id)).toBeNull();
    expect(await refusal(ways.code(id))).toBe('identity.wallet_recovery_over');
  });

  it('is stopped from any session, also while the code is on its way or is being looked at, and then gives no proof', async () => {
    const id = await person();
    await ways.start(id);
    at.down = true;
    expect(await ways.stop(id, randomUUID()), 'the provider isn’t needed for it').toEqual({ stopped: true, opened: false });
    expect(await ways.stop(id, randomUUID())).toEqual({ stopped: false, opened: false });
    at.down = false;
    expect(await told(id)).toEqual(['wallet_recovery_started', 'wallet_recovery_stopped']);

    await ways.start(id);
    await due(id);
    at.during = () => ways.stop(id, randomUUID());
    expect(await refusal(ways.code(id))).toBe('identity.wallet_recovery_over');
    at.during = null;
    await ways.start(id);
    await due(id);
    await ways.code(id);
    at.during = () => ways.stop(id, randomUUID());
    expect(await refusal(ways.prove(id, `otp-2 ${CODE}`))).toBe('identity.wallet_recovery_over');
    expect(await told(id)).not.toContain('wallet_recovery_done');
  });

  // Catches: an owner who is told that nothing opens their wallet, while whoever had the code can still let a passkey in.
  it('says when it was stopped too late, and then tells nobody that it was stopped', async () => {
    const id = await person();
    await ways.start(id);
    await due(id);
    await ways.code(id);
    await ways.prove(id, `otp-1 ${CODE}`);
    expect(await ways.stop(id, randomUUID())).toEqual({ stopped: true, opened: true });
    expect(await told(id)).toEqual(['wallet_recovery_started', 'wallet_recovery_done']);
    expect(await refusal(ways.code(id))).toBe('identity.wallet_recovery_over');
    expect(await ways.stop(id, randomUUID())).toEqual({ stopped: false, opened: false });
  });

  it('belongs to one person: nobody else sees it, stops it or uses its code', async () => {
    const [mine, theirs] = [await person(), await person('somebody-else@mail.test')];
    await ways.start(mine);
    expect(await ways.running(theirs)).toBeNull();
    expect(await ways.stop(theirs, randomUUID())).toMatchObject({ stopped: false });
    await due(mine);
    await ways.code(mine);
    expect(await refusal(ways.prove(theirs, `otp-1 ${CODE}`))).toBe('identity.wallet_recovery_over');
    await ways.start(theirs);
    await due(theirs);
    expect(await refusal(ways.prove(theirs, `otp-1 ${CODE}`))).toBe('identity.wallet_recovery_code');
    expect(await ways.running(mine)).toMatchObject({ isDue: true });
  });

  it('makes one of many presses at once, and mails at most five codes', async () => {
    const press = <T>(work: () => Promise<T>) => Promise.all(Array.from({ length: 8 }, work));
    // One after the other for ten people: a press that waits by failing and trying again runs out of tries only now and then (#22292).
    for (let round = 0; round < 10; round += 1) {
      sent.length = 0;
      const id = await person();
      expect(new Set((await press(() => ways.start(id))).map((one) => one.dueAt)).size).toBe(1);
      expect(await told(id)).toEqual(['wallet_recovery_started']);
      await due(id);
      const codes = await press(() => refusal(ways.code(id)));
      expect(codes.sort()).toEqual([...Array(3).fill('identity.wallet_recovery_too_many'), ...Array(5).fill('it went')]);
      expect(sent).toHaveLength(5);
    }
  });

  it('begins at most three times a day', async () => {
    const id = await person();
    await ways.start(id);
    for (const _ of [1, 2, 3]) await ways.stop(id, randomUUID()).then(() => refusal(ways.start(id)));
    expect(await refusal(ways.start(id))).toBe('identity.wallet_recovery_too_many');
  });

  it('isn’t there without a wait set by the owner, while anybody can have a code sent, or without the wallet’s own yes', async () => {
    const id = await person();
    const unset = walletWayBack({ sql, provider, waitSeconds: undefined, now: () => new Date() });
    expect((await unset.kept(id)).offers).toBeNull();
    expect(await refusal(unset.start(id))).toBe('identity.wallet_recovery_unset');
    at.openDoor = true;
    expect((await ways.kept(id)).offers).toBeNull();
    expect(await refusal(ways.start(id))).toBe('identity.wallet_recovery_unset');
    at.openDoor = false;
    await ways.start(id);
    await due(id);
    at.openDoor = true;
    expect(await refusal(ways.code(id))).toBe('identity.wallet_recovery_unset');
    at.openDoor = false;
    expect(await refusal(ways.start(await person(null)))).toBe('identity.wallet_recovery_no_mail');
    expect(await refusal(ways.start(await person('anybody@example.com')))).toBe('identity.wallet_recovery_unset');
    expect(sent).toEqual([]);
  });

  it('goes no further while the account is frozen', async () => {
    const id = await person();
    await ways.start(id);
    await due(id);
    await sql`UPDATE users SET status = 'frozen' WHERE id = ${id}`;
    expect(await refusal(ways.code(id))).toBe('identity.wallet_recovery_frozen');
    expect(await refusal(ways.prove(id, `otp-1 ${CODE}`))).toBe('identity.wallet_recovery_frozen');
    expect(await ways.stop(id, randomUUID()), 'stopping it always goes').toMatchObject({ stopped: true });
  });

  it('sends no code to somebody who froze the account while the press waited for its turn', async () => {
    const id = await person();
    await ways.start(id);
    await due(id);
    let pressed: Promise<unknown> | undefined;
    await sql.begin(async (tx) => {
      const [me] = await tx<{ pid: number }[]>`SELECT pg_backend_pid() AS pid FROM users WHERE id = ${id} FOR UPDATE`;
      pressed = refusal(ways.code(id));
      await vi.waitFor(
        async () => {
          const waits = await sql`SELECT pid FROM pg_stat_activity WHERE ${me!.pid}::int = ANY (pg_blocking_pids(pid))`;
          expect(waits).toHaveLength(1);
        },
        { timeout: 5_000 },
      );
      await tx`INSERT INTO account_self_freezes (user_id, reason) VALUES (${id}, 'compromise')`;
    });
    expect(await pressed).toBe('identity.wallet_recovery_frozen');
    expect(sent).toEqual([]);
  });
});

it('takes only a whole number of seconds as the wait', () => {
  expect([parseWalletRecoveryWait(undefined), parseWalletRecoveryWait(' '), parseWalletRecoveryWait('259200')]).toEqual([
    undefined,
    undefined,
    259_200,
  ]);
  for (const wrong of ['0', '-1', '3d', '1.5', '99999999']) expect(() => parseWalletRecoveryWait(wrong)).toThrow();
});
