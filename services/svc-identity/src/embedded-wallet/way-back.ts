/**
 * The way back into a wallet whose only passkey is lost. Its owner said with that passkey, while they had it, that a code mailed by the wallet's provider may
 * let them in. We never see the code and can't use it: our part is to say when it may be sent. That is after a wait, told everywhere at its beginning, and
 * stopped from any device where they are signed in. So neither we nor somebody who only has the mailbox gets in quietly.
 */
import type {
  IdentityEmbeddedWalletKept,
  WalletRecovery,
  WalletRecoveryRefusal,
} from '@intafaced/contracts/identity-embedded-wallet-procedures';
import { transaction, type Queryable } from '@intafaced/db';
import type { Sql, TransactionSql } from 'postgres';
import { z } from 'zod';
import { recordFactorChange } from '../auth/factor-changed-notice.js';
import { securityLockHolds } from '../auth/security-lock.js';
import { maskEmail } from '../ops/account-directory.js';
import { ProviderRefusedError, ProviderUnavailableError, type WalletAtProvider, type WalletCodes } from './turnkey.js';

const MAX_WAIT_SECONDS = 30 * 24 * 3600;
/** So long after the wait it can still be finished. Then it is over, so that none stays open behind somebody who forgot it. */
const OPEN_SECONDS = 7 * 24 * 3600;
const STARTS_A_DAY = 3;
const CODES_EACH = 5;

export class WalletRecoveryError extends Error {
  constructor(readonly code: WalletRecoveryRefusal) {
    super(code);
    this.name = 'WalletRecoveryError';
  }
}

export function parseWalletRecoveryWait(raw: string | undefined): number | undefined {
  const value = raw?.trim() ?? '';
  if (value === '') return undefined;
  if (!/^\d+$/.test(value) || Number(value) > MAX_WAIT_SECONDS || Number(value) < 1)
    throw new Error('IDENTITY_WALLET_RECOVERY_WAIT_SECONDS must be whole seconds, from 1 to 30 days');
  return Number(value);
}

export interface WayBackDeps {
  readonly sql: Sql;
  readonly provider: WalletCodes | null;
  /** The owner's own setting. Undefined: nobody set it, and then there is no way back by mail. */
  readonly waitSeconds: number | undefined;
  readonly now: () => Date;
  /** The notices go out. */
  readonly afterCommit?: () => void;
}

const userRow = z.object({ email: z.string().nullable(), proven: z.boolean(), status: z.string(), frozen: z.boolean() });
const row = z.object({
  id: z.string(),
  organization_id: z.string(),
  waiting_since: z.date(),
  due_at: z.date(),
  ends_at: z.date(),
  codes_sent: z.number(),
  otp_id: z.string().nullable(),
  told_open: z.boolean(),
  is_due: z.boolean(),
  is_over: z.boolean(),
});
type Row = z.infer<typeof row>;
const view = (it: Row): WalletRecovery => ({
  since: it.waiting_since.toISOString(),
  dueAt: it.due_at.toISOString(),
  isDue: it.is_due,
  endsAt: it.ends_at.toISOString(),
});
const no = (code: WalletRecoveryRefusal) => new WalletRecoveryError(code);
// External: whatever mail is sent to this address, the provider's code for it is always the same public one.
const HAS_PUBLIC_CODE = /@example\.com$/i;

export function walletWayBack({ sql, provider, waitSeconds, now, afterCommit }: WayBackDeps) {
  async function asked<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (err) {
      if (err instanceof ProviderUnavailableError || err instanceof ProviderRefusedError) throw no('identity.wallet_recovery_down');
      throw err;
    }
  }
  /** Asked each time: whoever runs the provider's account can turn on there that anybody has codes sent, and then no wait holds. */
  const waits = async (): Promise<number | null> =>
    provider && waitSeconds !== undefined && (await provider.onlyWeSend()) ? waitSeconds : null;

  /**
   * Each of these begins with the person's own row (`person`), so presses at once go one after the other. What is read after that lock has to be as it is
   * then: with one picture of the whole transaction a press that waited could only fail and try again, and the fifth time it ended in an error.
   */
  const locked = <T>(work: (tx: TransactionSql) => Promise<T>): Promise<T> => transaction(sql, work, { isolation: 'read committed' });

  async function person(tx: Queryable, userId: string) {
    // Locked by itself: the statement that waits for a lock still sees a freeze set in the meantime as not there.
    await tx`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
    const [user] = userRow.array().parse(
      await tx`
      SELECT u.email::text AS email, u.email_verified_at IS NOT NULL AS proven, u.status::text AS status,
             EXISTS (SELECT 1 FROM account_self_freezes f WHERE f.user_id = u.id AND f.state = 'frozen') AS frozen
      FROM users u WHERE u.id = ${userId}`,
    );
    return user;
  }
  async function notFrozen(tx: Queryable, userId: string): Promise<void> {
    const user = await person(tx, userId);
    if (!user || user.status !== 'active' || user.frozen || (await securityLockHolds(tx, userId)))
      throw no('identity.wallet_recovery_frozen');
  }
  async function open(tx: Queryable, userId: string): Promise<Row | null> {
    const [one] = row.array().parse(
      await tx`
      SELECT id, organization_id, waiting_since, due_at, ends_at, codes_sent, otp_id, opened_at IS NOT NULL AS told_open,
             due_at <= clock_timestamp() AS is_due, ends_at <= clock_timestamp() AS is_over
      FROM wallet_recoveries WHERE user_id = ${userId} AND state = 'waiting'`,
    );
    return one ?? null;
  }
  /** The one that runs, its wait over, for a person who may go on with it now. */
  async function goesOn(tx: Queryable, userId: string): Promise<Row> {
    await notFrozen(tx, userId);
    const it = await open(tx, userId);
    if (!it || it.is_over) throw no('identity.wallet_recovery_over');
    if (!it.is_due) throw no('identity.wallet_recovery_waits');
    return it;
  }
  async function theirs(userId: string): Promise<WalletAtProvider & { readonly email: string }> {
    const wallet = provider && (await provider.walletOf(userId));
    if (!wallet) throw no('identity.wallet_recovery_no_wallet');
    const { email } = wallet;
    if (!email) throw no('identity.wallet_recovery_no_mail');
    return { ...wallet, email };
  }

  return {
    kept: (userId: string): Promise<IdentityEmbeddedWalletKept> =>
      asked(async () => {
        const [wallet, wait, [user]] = await Promise.all([
          provider?.walletOf(userId) ?? null,
          waits(),
          sql<{ email: string | null }[]>`SELECT email::text AS email FROM users WHERE id = ${userId} AND email_verified_at IS NOT NULL`,
        ]);
        return {
          wallet: wallet && {
            organizationId: wallet.organizationId,
            ownerId: wallet.ownerId,
            passkeys: [...wallet.passkeys],
            mail: wallet.email === null ? null : maskEmail(wallet.email),
          },
          offers: wait === null || !user?.email || HAS_PUBLIC_CODE.test(user.email) ? null : { mail: user.email, waitSeconds: wait },
        };
      }),

    async running(userId: string): Promise<WalletRecovery | null> {
      const it = await open(sql, userId);
      return it && !it.is_over ? view(it) : null;
    },

    start: (userId: string): Promise<WalletRecovery> =>
      asked(async () => {
        const wait = await waits();
        if (wait === null) throw no('identity.wallet_recovery_unset');
        const wallet = await theirs(userId);
        if (HAS_PUBLIC_CODE.test(wallet.email)) throw no('identity.wallet_recovery_unset');
        const it = await locked(async (tx) => {
          await notFrozen(tx, userId);
          const running = await open(tx, userId);
          if (running && !running.is_over) return running;
          if (running)
            await tx`UPDATE wallet_recoveries SET state = 'expired', over_at = clock_timestamp() WHERE id = ${running.id} AND state = 'waiting'`;
          const [today] = await tx<{ n: number }[]>`
            SELECT count(*)::int AS n FROM wallet_recoveries
            WHERE user_id = ${userId} AND created_at > clock_timestamp() - interval '1 day'`;
          if ((today?.n ?? 0) >= STARTS_A_DAY) throw no('identity.wallet_recovery_too_many');
          await tx`
            INSERT INTO wallet_recoveries (user_id, organization_id, state, wait_seconds, waiting_since, due_at, ends_at)
            SELECT ${userId}, ${wallet.organizationId}, 'waiting', ${wait}, t.at, t.at + make_interval(secs => ${wait}),
                   t.at + make_interval(secs => ${wait + OPEN_SECONDS})
            FROM (SELECT clock_timestamp() AS at) t`;
          const made = await open(tx, userId);
          if (!made) throw new Error('identity.wallet_recoveries took the row but holds none');
          await recordFactorChange(tx, {
            userId,
            change: 'wallet_recovery_started',
            signIns: { endNone: 'no_way_in_changed' },
            now: now(),
            until: made.due_at,
          });
          return made;
        });
        afterCommit?.();
        return view(it);
      }),

    /**
     * Needs nothing but a sign-in, and the provider isn't asked: it always goes. `opened`: a code was right before that. Then no other one goes out, but a new
     * passkey may open the wallet already, and nobody is told that none does. Its owner heard of it when it happened.
     */
    async stop(userId: string, sessionId: string): Promise<{ stopped: boolean; opened: boolean }> {
      const stopped = await locked(async (tx) => {
        await person(tx, userId);
        const [was] = await tx<{ opened: boolean }[]>`
          UPDATE wallet_recoveries SET state = 'stopped', over_at = clock_timestamp(), stopped_by_session = ${sessionId}, otp_id = NULL
          WHERE user_id = ${userId} AND state = 'waiting' RETURNING opened_at IS NOT NULL AS opened`;
        if (!was) return { stopped: false, opened: false };
        if (was.opened) return { stopped: true, opened: true };
        await recordFactorChange(tx, {
          userId,
          change: 'wallet_recovery_stopped',
          signIns: { endNone: 'no_way_in_changed' },
          now: now(),
        });
        return { stopped: true, opened: false };
      });
      if (stopped.stopped) afterCommit?.();
      return stopped;
    },

    code: (userId: string): Promise<{ target: string; sentTo: string }> =>
      asked(async () => {
        if (!provider || (await waits()) === null) throw no('identity.wallet_recovery_unset');
        const wallet = await theirs(userId);
        // Counted before it is sent, so that a lost answer sends no more of them than that.
        const it = await locked(async (tx) => {
          const found = await goesOn(tx, userId);
          if (found.organization_id !== wallet.organizationId) throw no('identity.wallet_recovery_over');
          if (found.codes_sent >= CODES_EACH) throw no('identity.wallet_recovery_too_many');
          await tx`UPDATE wallet_recoveries SET codes_sent = codes_sent + 1, otp_id = NULL WHERE id = ${found.id}`;
          return found;
        });
        const { otpId, target } = await provider.sendCode(wallet.email);
        const noted = await sql`UPDATE wallet_recoveries SET otp_id = ${otpId} WHERE id = ${it.id} AND state = 'waiting' RETURNING id`;
        if (noted.length === 0) throw no('identity.wallet_recovery_over');
        return { target, sentTo: maskEmail(wallet.email) };
      }),

    prove: (userId: string, sealed: string): Promise<string> =>
      asked(async () => {
        if (!provider) throw no('identity.wallet_recovery_unset');
        const { otp_id: otpId } = await locked((tx) => goesOn(tx, userId));
        if (otpId === null) throw no('identity.wallet_recovery_code');
        const proof = await provider.proofOf({ otpId, sealed });
        if (proof === null) throw no('identity.wallet_recovery_code');
        // With it the page can let a new passkey in at the provider, and we hear of that only if it tells us. So its owner is told before it has it, and not
        // one second later: a page that somebody else wrote says nothing.
        await locked(async (tx) => {
          const it = await goesOn(tx, userId);
          if (it.otp_id !== otpId) throw no('identity.wallet_recovery_over');
          if (it.told_open) return;
          await tx`UPDATE wallet_recoveries SET opened_at = clock_timestamp() WHERE id = ${it.id}`;
          await recordFactorChange(tx, {
            userId,
            change: 'wallet_recovery_done',
            signIns: { endNone: 'no_way_in_changed' },
            now: now(),
          });
        });
        afterCommit?.();
        return proof;
      }),

    done: (userId: string, credentialId: string): Promise<number> =>
      asked(async () => {
        const wallet = provider && (await provider.walletOf(userId));
        if (!wallet) throw no('identity.wallet_recovery_no_wallet');
        if (!wallet.passkeys.some((one) => one.credentialId === credentialId)) throw no('identity.wallet_recovery_over');
        await sql`
          UPDATE wallet_recoveries SET state = 'done', over_at = clock_timestamp(), otp_id = NULL
          WHERE user_id = ${userId} AND state = 'waiting' AND opened_at IS NOT NULL`;
        return wallet.passkeys.length;
      }),
  };
}
export type WalletWayBack = ReturnType<typeof walletWayBack>;
