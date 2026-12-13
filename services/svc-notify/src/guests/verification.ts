import { createHash, randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { Sql } from 'postgres';
import { transaction, type Queryable } from '@intafaced/db';
import { createTranslator } from '@intafaced/i18n';
import type {
  GuestVerificationCode,
  GuestVerificationEraseReceipt,
  GuestVerificationReceipt,
  GuestVerificationSendInput,
} from '@intafaced/contracts';
import {
  guestVerificationEraseInputSchema,
  guestVerificationEraseReceiptSchema,
  guestVerificationGetInputSchema,
  guestVerificationLinkMatches,
  guestVerificationReceiptSchema,
  guestVerificationSendInputSchema,
} from '@intafaced/contracts/guest-verification';
import { ChannelDeliveryError, ChannelRefusal, type NotificationChannel } from '../channels/channel.js';
import type { StatusMailer } from '../status-page/mailer.js';

export class GuestVerificationError extends Error {
  constructor(
    readonly code: GuestVerificationCode,
    options?: ErrorOptions,
  ) {
    super(code, options);
    this.name = 'GuestVerificationError';
  }
}

export type Producer = 'svc-support';

export type GuestVerificationMail = {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly transportKey: string;
};

export type GuestMailOutcome = { readonly status: 'accepted' | 'refused' | 'unknown'; readonly reference?: string | null };

export interface GuestMailSender {
  readonly notConnected: 'vendor.email' | null;
  send(mail: GuestVerificationMail): Promise<GuestMailOutcome>;
}

const NO_GUEST_MAIL_SENDER: GuestMailSender = {
  notConnected: 'vendor.email',
  send: async () => ({ status: 'refused' }),
};

export function channelGuestMailSender(channel: NotificationChannel | undefined | null): GuestMailSender {
  if (!channel || channel.channel !== 'email' || channel.unavailableReason !== null) return NO_GUEST_MAIL_SENDER;
  return {
    notConnected: null,
    async send(mail) {
      try {
        const result = await channel.deliver({
          notificationId: mail.transportKey,
          userId: 'support-guest',
          channel: 'email',
          kind: 'support.guest_verify',
          severity: 'info',
          titleKey: 'notify.support.guest_verify.title',
          bodyKey: 'notify.support.guest_verify.body',
          title: mail.subject,
          body: mail.text,
          href: null,
          locale: 'en',
          address: mail.to,
          idempotencyKey: mail.transportKey,
        });
        return { status: 'accepted', reference: result.reference };
      } catch (error) {
        if (error instanceof ChannelRefusal) return { status: 'refused' };
        if (
          error instanceof ChannelDeliveryError &&
          error.status !== null &&
          error.status >= 400 &&
          error.status < 500 &&
          ![408, 425, 429].includes(error.status)
        )
          return { status: 'refused' };
        return { status: 'unknown' };
      }
    },
  };
}

export function outboxGuestMailSender(mailer: StatusMailer): GuestMailSender {
  if (mailer.kind !== 'local-outbox') return NO_GUEST_MAIL_SENDER;
  return {
    notConnected: null,
    async send(mail) {
      const outcome = await mailer.send({
        to: mail.to,
        subject: mail.subject,
        text: mail.text,
        key: mail.transportKey,
        purpose: 'guest-verify',
      });
      return { status: outcome.status === 'accepted' || outcome.status === 'refused' ? outcome.status : 'unknown' };
    },
  };
}

type Row = {
  id: string;
  business_key: string;
  fingerprint: string;
  status: GuestVerificationReceipt['status'];
  code: GuestVerificationCode | null;
  reference: string | null;
  attempted_at: Date | null;
  accepted_at: Date | null;
  claim_token: string | null;
  lease_until: Date | null;
};

const fingerprint = (input: GuestVerificationSendInput) =>
  createHash('sha256')
    .update(
      JSON.stringify([
        input.businessKey,
        input.guestRequestId.toLowerCase(),
        input.recipientEmail.toLowerCase(),
        input.tokenId,
        new Date(input.expiresAt).toISOString(),
      ]),
    )
    .digest('hex');

function receipt(row: Row): GuestVerificationReceipt {
  return guestVerificationReceiptSchema.parse({
    notificationId: row.id,
    businessKey: row.business_key,
    status: row.status,
    code: row.code,
    reference: row.reference,
    attemptedAt: row.attempted_at?.toISOString() ?? null,
    acceptedAt: row.accepted_at?.toISOString() ?? null,
  });
}

const RETRYABLE: readonly (GuestVerificationCode | null)[] = [
  'guest.notification_unconfigured',
  'guest.configuration_unverified',
  'guest.address_rate_limited',
];

const safeReference = (reference: string | null | undefined) =>
  reference && /^[A-Za-z0-9._:-]{1,256}$/.test(reference) && !reference.includes('://') ? reference : null;

const addressHash = (email: string) => createHash('sha256').update(`guest-verify:${email.toLowerCase()}`).digest('hex');

export interface GuestVerificationOptions {
  readonly origin: string | null | undefined;
  readonly enabled?: boolean;
  readonly timeoutMs?: number;
  readonly addressMaxPerWindow?: number;
  readonly addressWindowMs?: number;
  readonly now?: () => Date;
}

export class GuestVerificationService {
  constructor(
    private readonly sql: Sql,
    private readonly sender: GuestMailSender,
    private readonly options: GuestVerificationOptions,
  ) {}

  private readonly t = createTranslator('en', undefined, { mode: 'prod' });

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  private async expire(tx: Queryable, producer: Producer, businessKey: string): Promise<void> {
    await tx`UPDATE notify.guest_verifications SET status = 'unresolved', code = 'guest.acceptance_unknown', lease_until = NULL,
      updated_at = now()
      WHERE producer = ${producer} AND business_key = ${businessKey} AND status = 'attempting' AND lease_until <= clock_timestamp()`;
  }

  async send(producer: Producer, raw: GuestVerificationSendInput): Promise<GuestVerificationReceipt> {
    const input = guestVerificationSendInputSchema.parse(raw);
    const origin = this.options.origin?.trim() ?? '';
    const requestId = input.guestRequestId.toLowerCase();
    const timeoutMs = this.options.timeoutMs ?? 5000;
    const leaseMs = 2 * timeoutMs + 1000;
    const print = fingerprint(input);
    const claimStartedAt = performance.now();
    let prepared: { row: Row; attempt: boolean };
    try {
      prepared = await transaction(
        this.sql,
        async (tx) => {
          await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`notify.guest-verify:${producer}:${requestId}`}, 0))`;
          const erased = await tx`SELECT 1 FROM notify.guest_verification_erasures
            WHERE producer = ${producer} AND guest_request_id = ${requestId}`;
          if (erased.length) throw new GuestVerificationError('guest.request_erased');
          await this.expire(tx, producer, input.businessKey);
          const [prior] = await tx<Row[]>`SELECT * FROM notify.guest_verifications
            WHERE producer = ${producer} AND business_key = ${input.businessKey}`;
          if (prior && prior.fingerprint !== print) throw new GuestVerificationError('guest.request_conflict');
          if (
            prior &&
            !(prior.status === 'queued' || (prior.status === 'refused' && prior.attempted_at === null && RETRYABLE.includes(prior.code)))
          )
            return { row: prior, attempt: false };
          const blocked: GuestVerificationCode | null =
            this.sender.notConnected !== null
              ? 'guest.notification_unconfigured'
              : this.options.enabled === false
                ? 'guest.configuration_unverified'
                : null;
          if (!blocked) {
            if (origin === '') throw new GuestVerificationError('guest.link_origin_unset');
            if (!guestVerificationLinkMatches(input.link, origin)) throw new GuestVerificationError('guest.link_origin_mismatch');
            if (Date.parse(input.expiresAt) <= this.now().getTime()) throw new GuestVerificationError('guest.link_expired');
          }
          let row = prior;
          if (!row) {
            [row] = await tx<Row[]>`INSERT INTO notify.guest_verifications
              (producer, business_key, fingerprint, guest_request_id, recipient_email, token_id, expires_at, status)
              VALUES (${producer}, ${input.businessKey}, ${print}, ${requestId}, ${input.recipientEmail},
                ${input.tokenId}, ${input.expiresAt}, 'queued')
              RETURNING *`;
          }
          if (blocked) {
            [row] = await tx<Row[]>`UPDATE notify.guest_verifications SET status = 'refused', code = ${blocked},
              updated_at = now() WHERE id = ${row!.id} RETURNING *`;
            return { row: row!, attempt: false };
          }
          const address = addressHash(input.recipientEmail);
          const windowMs = this.options.addressWindowMs ?? 900000;
          await tx`DELETE FROM notify.guest_verification_rate_windows
            WHERE window_start < floor(extract(epoch FROM clock_timestamp()) * 1000 / ${windowMs})::bigint - 1`;
          const budget = await tx`INSERT INTO notify.guest_verification_rate_windows (address_hash, window_start, attempts)
            VALUES (${address}, floor(extract(epoch FROM clock_timestamp()) * 1000 / ${windowMs})::bigint, 1)
            ON CONFLICT (address_hash, window_start) DO UPDATE SET attempts = guest_verification_rate_windows.attempts + 1
            WHERE guest_verification_rate_windows.attempts < ${this.options.addressMaxPerWindow ?? 3}
            RETURNING attempts`;
          if (!budget.length) {
            [row] = await tx<Row[]>`UPDATE notify.guest_verifications SET status = 'refused', code = 'guest.address_rate_limited',
              updated_at = now() WHERE id = ${row!.id} RETURNING *`;
            return { row: row!, attempt: false };
          }
          [row] = await tx<Row[]>`UPDATE notify.guest_verifications SET status = 'attempting', code = NULL,
            attempted_at = clock_timestamp(), claim_token = ${randomUUID()},
            lease_until = clock_timestamp() + ${leaseMs} * interval '1 millisecond', updated_at = now()
            WHERE id = ${row!.id} RETURNING *`;
          return { row: row!, attempt: true };
        },
        { isolation: 'read committed' },
      );
    } catch (error) {
      if (error instanceof GuestVerificationError) throw error;
      throw new GuestVerificationError('guest.storage_unavailable');
    }
    if (!prepared.attempt) return receipt(prepared.row);

    const t = this.t;
    let status: 'accepted' | 'refused' | 'unresolved';
    let code: GuestVerificationCode | null = null;
    let reference: string | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const leaseUntil = prepared.row.lease_until?.getTime() ?? NaN;
      const attemptedAt = prepared.row.attempted_at?.getTime() ?? NaN;
      const elapsed = performance.now() - claimStartedAt;
      const remaining = Math.min(Math.min(leaseMs, leaseUntil - attemptedAt) - elapsed, leaseUntil - Date.now());
      if (!Number.isFinite(remaining) || elapsed < 0 || remaining < timeoutMs) throw new Error('lease too short');
      const outcome = await Promise.race([
        this.sender.send({
          to: input.recipientEmail,
          subject: t.tUnsafe('notify.support.guest_verify.title'),
          text: t.tUnsafe('notify.support.guest_verify.body', { link: input.link, expiresAt: new Date(input.expiresAt).toISOString() }),
          transportKey: `guest-verify-v1:${createHash('sha256').update(`${producer}:${input.businessKey}`).digest('hex')}`,
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('guest verification mail deadline')), timeoutMs);
        }),
      ]);
      if (outcome.status === 'accepted') [status, reference] = ['accepted', safeReference(outcome.reference)];
      else if (outcome.status === 'refused') [status, code] = ['refused', 'guest.gateway_refused'];
      else [status, code] = ['unresolved', 'guest.acceptance_unknown'];
    } catch {
      [status, code] = ['unresolved', 'guest.acceptance_unknown'];
    } finally {
      if (timer) clearTimeout(timer);
    }
    try {
      const [finished] = await this.sql<
        Row[]
      >`UPDATE notify.guest_verifications SET status = ${status}, code = ${code}, reference = ${reference},
        accepted_at = CASE WHEN ${status} = 'accepted' THEN greatest(attempted_at, clock_timestamp()) ELSE NULL END,
        lease_until = NULL, updated_at = now()
        WHERE id = ${prepared.row.id} AND claim_token = ${prepared.row.claim_token} AND status = 'attempting'
        RETURNING *`;
      return finished ? receipt(finished) : (await this.get(producer, { businessKey: input.businessKey }))!;
    } catch (cause) {
      throw new GuestVerificationError('guest.storage_unavailable', { cause });
    }
  }

  async get(producer: Producer, raw: { businessKey: string }): Promise<GuestVerificationReceipt | null> {
    const input = guestVerificationGetInputSchema.parse(raw);
    try {
      await this.expire(this.sql, producer, input.businessKey);
      const [row] = await this.sql<Row[]>`SELECT * FROM notify.guest_verifications
        WHERE producer = ${producer} AND business_key = ${input.businessKey}`;
      return row ? receipt(row) : null;
    } catch (cause) {
      throw new GuestVerificationError('guest.storage_unavailable', { cause });
    }
  }

  async erase(producer: Producer, raw: { guestRequestId: string }): Promise<GuestVerificationEraseReceipt> {
    const requestId = guestVerificationEraseInputSchema.parse(raw).guestRequestId.toLowerCase();
    try {
      return await transaction(
        this.sql,
        async (tx) => {
          await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`notify.guest-verify:${producer}:${requestId}`}, 0))`;
          const [previous] = await tx<{ erased_count: number; erased_at: Date }[]>`SELECT erased_count, erased_at
            FROM notify.guest_verification_erasures WHERE producer = ${producer} AND guest_request_id = ${requestId}`;
          if (previous)
            return guestVerificationEraseReceiptSchema.parse({
              guestRequestId: requestId,
              erasedCount: previous.erased_count,
              erasedAt: previous.erased_at.toISOString(),
            });
          const busy = await tx`SELECT 1 FROM notify.guest_verifications WHERE producer = ${producer}
            AND guest_request_id = ${requestId} AND status = 'attempting' AND lease_until > clock_timestamp()`;
          if (busy.length) throw new GuestVerificationError('guest.delivery_in_progress');
          await tx`UPDATE notify.guest_verifications SET status = 'unresolved', code = 'guest.acceptance_unknown', lease_until = NULL,
            updated_at = now() WHERE producer = ${producer} AND guest_request_id = ${requestId} AND status = 'attempting'`;
          const addresses = await tx<{ recipient_email: string }[]>`SELECT DISTINCT recipient_email FROM notify.guest_verifications
            WHERE producer = ${producer} AND guest_request_id = ${requestId} AND recipient_email IS NOT NULL`;
          if (addresses.length)
            await tx`DELETE FROM notify.guest_verification_rate_windows
              WHERE address_hash IN ${tx(addresses.map((a) => addressHash(a.recipient_email)))}`;
          const erased =
            await tx`UPDATE notify.guest_verifications SET recipient_email = NULL, fingerprint = 'erased', reference = NULL, erased_at = now(), updated_at = now()
            WHERE producer = ${producer} AND guest_request_id = ${requestId} AND erased_at IS NULL RETURNING id`;
          const [stone] = await tx<{ erased_at: Date }[]>`INSERT INTO notify.guest_verification_erasures
            (producer, guest_request_id, erased_count) VALUES (${producer}, ${requestId}, ${erased.length}) RETURNING erased_at`;
          return guestVerificationEraseReceiptSchema.parse({
            guestRequestId: requestId,
            erasedCount: erased.length,
            erasedAt: stone!.erased_at.toISOString(),
          });
        },
        { isolation: 'read committed' },
      );
    } catch (error) {
      if (error instanceof GuestVerificationError) throw error;
      throw new GuestVerificationError('guest.storage_unavailable');
    }
  }
}
