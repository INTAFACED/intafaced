import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { callerOf, Refusal, writtenCalls, type FrontDoor } from '@intafaced/feature-kit';
import * as calls from '@intafaced/trader-record-contract';
import type { TraderRecord } from '@intafaced/trader-record-contract';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { App } from '../app.js';
import { ticks } from '../clock.js';
import { readingOf } from '../domain/build.js';
import { endOf } from '../domain/end.js';
import { atTime } from '../domain/evidence.js';
import { holdAddress } from '../domain/forget.js';
import type { Jobs } from '../domain/jobs.js';
import { TYPICAL } from '../domain/pace.js';
import { VenueError } from '../errors.js';
import { EXAMPLE_KEY } from '../files/example.js';
import { checkFile } from '../files/sign.js';
import { InTurn } from '../in-turn.js';
import type { Db } from '../store/db.js';
import { isRecord } from '@intafaced/contracts/guards';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DAY = 86_400_000;
const HOUR = 3_600_000;
const PAGE = 500;
/** Readings, however many people wait for one of them. */
const MAX_WAITING = 100;
/** The largest record has 100,000 rows, 17 to 35 MB. This is a file of 36 MB as base64, and what stands around it. */
const VERIFY_LIMIT = 48 * 1024 * 1024 + 1024;
/** Our page has two small examples checked when it opens. So small files have room of their own, and only larger ones are counted by the hour. */
const VERIFY_SMALL = 1024 * 1024;
/** What may be on its way or being checked at one time, of one caller and of all together: three of the largest files, and as much as one in small ones. */
const ROOM = { large: { one: VERIFY_LIMIT, all: 3 * VERIFY_LIMIT }, small: { one: VERIFY_LIMIT / 3, all: VERIFY_LIMIT } };
const CHECKS_PER_HOUR = 60;
const UPLOAD_SILENCE_MS = 30_000;

/** The same for one caller while the service runs, and nothing that leads back to their address. */
const SALT = randomBytes(16);
const markOf = (ip: string): string => createHmac('sha256', SALT).update(ip).digest('hex').slice(0, 16);

/** So many an hour for one caller. Each new record costs many reads at the venue, and each check of a file much memory. */
class Allowance {
  private readonly used = new Map<string, number[]>();
  constructor(private readonly perHour: number) {}
  take(caller: string): boolean {
    const since = ticks() - HOUR;
    for (const [who, times] of this.used) if ((times.at(-1) ?? 0) < since) this.used.delete(who);
    const times = (this.used.get(caller) ?? []).filter((t) => t >= since);
    if (times.length >= this.perHour) return false;
    this.used.set(caller, [...times, ticks()]);
    return true;
  }
  giveBack(caller: string): void {
    this.used.get(caller)?.pop();
  }
}

/** Of a moment in the database. */
const dayOf = (ms: unknown): string => new Date(Number(ms)).toISOString().slice(0, 10);
const fromOf = (row: Record<string, unknown>): number | null => (row.asked_from_ms === null ? null : Number(row.asked_from_ms));

/**
 * Nobody has an account here, so the key is all that tells one request from another. With one that somebody could guess they would get the
 * link of somebody else.
 */
function keyOf(req: FastifyRequest): string {
  const key = req.headers['idempotency-key'];
  if (typeof key !== 'string' || !/^[\x21-\x7e]{32,128}$/.test(key))
    throw new Refusal(
      'trader_record.idempotency_key_missing',
      'Send an Idempotency-Key header: 32 to 128 characters, a new random one for every new record. The same one again gives the same record.',
    );
  return key;
}
const hashOf = (text: string): string => createHash('sha256').update(text).digest('hex');
/**
 * Whoever made a record can delete it, and nobody else. The key follows from the one of the request, which only they have, so the same
 * request sent again after a lost answer gets the same key. The database has a hash of both, and neither leads back.
 */
const deleteKeyOf = (requestKey: string): string => createHmac('sha256', requestKey).update('trader_record.delete').digest('hex');

export function registerApi(server: FastifyInstance, { app, jobs, door }: { app: App; jobs: Jobs; door: FrontDoor }): void {
  // The kit puts the name of the field in front. A person has no use for it, and the sentences of our contract stand without.
  server.addHook('preSerialization', async (_req, _reply, payload) => {
    if (!isRecord(payload) || payload.code !== 'trader_record.input_invalid' || !isRecord(payload.error)) return payload;
    return { ...payload, error: { ...payload.error, message: String(payload.error.message).replace(/^[a-zA-Z0-9.]+: /, '') } };
  });
  /** On their way or being checked. */
  const uploads = new Set<{ readonly caller: string; readonly size: number }>();
  const checks = new Allowance(CHECKS_PER_HOUR);
  // Before anything of the file is read: it stands in memory whole, more than once, and anybody may send one.
  server.addHook('onRequest', async (req, reply) => {
    if (req.method !== 'POST' || req.routeOptions.url !== calls.VERIFY_FILE.path) return;
    const no = (status: number, code: keyof typeof calls.VERIFY_FILE.refusals, message: string) =>
      reply.status(status).send({ code, error: { code, message } });
    const upload = { caller: markOf(callerOf(req, door)), size: Number(req.headers['content-length'] ?? VERIFY_LIMIT) };
    if (upload.size > VERIFY_LIMIT)
      return no(413, 'trader_record.file_too_large', 'We check files up to 36 MB here. Check a larger one with our public key.');
    const isLarge = upload.size > VERIFY_SMALL;
    const room = isLarge ? ROOM.large : ROOM.small;
    const together = [...uploads, upload].filter(({ size }) => size > VERIFY_SMALL === isLarge);
    const sizeOf = (some: typeof together): number => some.reduce((sum, { size }) => sum + size, 0);
    if (sizeOf(together) > room.all || sizeOf(together.filter(({ caller }) => caller === upload.caller)) > room.one)
      return no(503, 'trader_record.busy', 'Other files are being checked right now. Try again in a moment.');
    if (isLarge && !checks.take(upload.caller))
      return no(429, 'trader_record.too_many_requests', `At most ${CHECKS_PER_HOUR} large files an hour. Try again later.`);
    uploads.add(upload);
    reply.raw.once('close', () => uploads.delete(upload));
    // Node ends a connection that is silent for so long. The server's `requestTimeout` ends one that only drips.
    req.raw.setTimeout(UPLOAD_SILENCE_MS);
  });
  const serve = writtenCalls(server, 'trader_record');
  const { sql } = app;
  const allowance = new Allowance(app.settings.recordsPerHour);

  const rowOf = async (id: string | undefined) => {
    const [row] = id !== undefined && UUID.test(id) ? await sql`SELECT * FROM records WHERE id = ${id}` : [];
    if (row === undefined) throw new Refusal('trader_record.record_not_found', 'There is no such record.');
    return row;
  };
  /** The same, by somebody who wants to see it. So it stays for another while. */
  const askedFor = async (id: string | undefined) => {
    const row = await rowOf(id);
    await sql`UPDATE records SET last_asked_at = now() WHERE id = ${row.id} AND last_asked_at < now() - interval '1 hour'`;
    return row;
  };
  const view = async (id: string): Promise<TraderRecord> => {
    const row = await askedFor(id);
    const [read] = await sql`SELECT (SELECT count(*) FROM fills WHERE address = ${row.address} AND NOT set_aside) AS trades,
      (SELECT count(*) FROM funding WHERE address = ${row.address}) AS funding,
      (SELECT count(*) FROM ledger_updates WHERE address = ${row.address}) AS transfers,
      (SELECT max(time_ms) FROM fills WHERE address = ${row.address}) AS last_trade`;
    return {
      id,
      address: String(row.address),
      state: row.state,
      followed: row.follows === true,
      followedSince: row.follows === true ? new Date(row.created_at).toISOString() : null,
      deletedBy: row.delete_key_hash === null ? 'link' : 'key',
      progress: {
        step: String(row.step),
        trades: Number(read?.trades),
        funding: Number(read?.funding),
        transfers: Number(read?.transfers),
        readTo: read?.last_trade == null ? null : dayOf(read.last_trade),
        minutesLeft: row.state === 'reading' ? app.pace.minutesLeft(readingOf(String(row.address), fromOf(row))) : null,
        isBesideOthers: row.state === 'reading' && app.pace.hasOthers(readingOf(String(row.address), fromOf(row))),
      },
      failure: row.failure,
      result: row.result,
    };
  };
  const ready = async (id: string | undefined) => {
    const row = await askedFor(id);
    if (row.state !== 'ready') throw new Refusal('trader_record.record_not_ready', 'This record is not ready.');
    return row;
  };

  const inTurn = new InTurn();
  serve(calls.RECORDS_CREATE, async ({ input, req }) => {
    const sent = keyOf(req);
    const key = hashOf(sent);
    const address = input.address.toLowerCase();
    // Rows start at a midnight, because the venue sums older funding by day.
    const askedFrom = input.from === undefined ? null : Math.ceil(Date.parse(input.from) / DAY) * DAY;
    const hash = hashOf(JSON.stringify([address, askedFrom, input.follow === true]));
    return inTurn.run(key, async () => {
      const [before] = await sql`SELECT id, request_hash FROM records WHERE request_key = ${key}`;
      if (before !== undefined && before.request_hash !== hash)
        throw new Refusal(
          'trader_record.idempotency_key_reused',
          'This Idempotency-Key was used for something else. A new record needs a new one.',
        );
      const deleteKey = deleteKeyOf(sent);
      const id =
        before === undefined
          ? await begin(req, { key, hash, deleteHash: hashOf(deleteKey), address, askedFrom, follows: input.follow === true })
          : String(before.id);
      return { ...(await view(id)), deleteKey };
    });
  });

  interface Wish {
    readonly key: string;
    readonly hash: string;
    readonly deleteHash: string;
    readonly address: string;
    readonly askedFrom: number | null;
    readonly follows: boolean;
  }
  /** A new record, or a "no" that leaves nothing behind. */
  const begin = async (req: FastifyRequest, { key, hash, deleteHash, address, askedFrom, follows }: Wish): Promise<string> => {
    if (app.settings.weightPerMinute === null)
      throw new Refusal(
        'trader_record.exchange_share_unset',
        'This service has no share of what Hyperliquid allows yet, so it asks Hyperliquid nothing. Records that are there stay readable.',
      );
    const caller = markOf(callerOf(req, door));
    if (askedFrom !== null) {
      // Before anything is begun, and by the venue's clock: what is accepted here is never too late when the record is made.
      const end = endOf(await clockOf(caller));
      if (askedFrom >= end)
        throw new Refusal(
          'trader_record.from_in_future',
          `A record ends on ${atTime(end)} now, so it cannot start on ${atTime(askedFrom)}. Choose an earlier day.`,
        );
    }
    // Whoever asks for what is being read already waits for the same reading, and takes no place of its own.
    const [same] = await sql`SELECT step FROM records
      WHERE state = 'reading' AND address = ${address} AND COALESCE(asked_from_ms, -1) = ${askedFrom ?? -1} LIMIT 1`;
    if (same === undefined) {
      const [waiting] =
        await sql`SELECT count(*) AS n FROM (SELECT DISTINCT address, asked_from_ms FROM records WHERE state = 'reading') r`;
      if (Number(waiting?.n) >= MAX_WAITING)
        throw new Refusal('trader_record.busy', 'Too many records are being built. Try again in a few minutes.');
    }
    if (!allowance.take(caller))
      throw new Refusal(
        'trader_record.too_many_requests',
        `At most ${app.settings.recordsPerHour} new records an hour. Records you already have stay readable.`,
      );
    const made = randomUUID();
    try {
      // Following and the record come together or not at all. Not while something of this address is being deleted.
      await jobs.turns.run(address, () =>
        sql.begin(async (tx) => {
          if (follows) await placeFor(tx, address);
          await holdAddress(tx, address);
          await tx`INSERT INTO accounts (address) VALUES (${address}) ON CONFLICT DO NOTHING`;
          await tx`INSERT INTO records (id, address, caller, asked_from_ms, state, step, follows, request_key, request_hash,
            delete_key_hash)
          VALUES (${made}, ${address}, ${caller}, ${askedFrom}, 'reading', ${String(same?.step ?? 'waiting')}, ${follows}, ${key}, ${hash},
            ${deleteHash})`;
        }),
      );
    } catch (err) {
      allowance.giveBack(caller);
      throw err;
    }
    return made;
  };

  const clockOf = async (caller: string): Promise<number> => {
    try {
      return await app.venue.now(caller);
    } catch (err) {
      if (err instanceof VenueError)
        throw new Refusal('trader_record.busy', 'Hyperliquid does not answer right now. Try again in a few minutes.');
      throw err;
    }
  };

  /** An address takes one place, however many of its records want it followed. Two who ask for the last place do so one after the other. */
  const placeFor = async (tx: Db, address: string): Promise<void> => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('trader_record.follow'))`;
    const [place] = await tx`SELECT count(DISTINCT address) AS others FROM records WHERE follows AND address <> ${address}`;
    if (Number(place?.others) >= app.settings.maxFollowed)
      throw new Refusal(
        'trader_record.too_many_followed',
        'No more addresses can be followed. Nothing was started; ask again without "follow".',
      );
  };

  serve(calls.PACE, async () => ({
    pointsPerMinute: app.settings.weightPerMinute,
    small: app.pace.minutesFor(TYPICAL.small),
    middle: app.pace.minutesFor(TYPICAL.middle),
    keepDays: app.settings.keepDays,
  }));

  serve(calls.RECORD_READ, ({ params }) => view(String(params.id)));

  serve(calls.RECORD_DELETE, async ({ params, input }) => {
    const { id, address, delete_key_hash: needed } = await rowOf(params.id);
    if (needed !== null && (input.deleteKey === undefined || hashOf(input.deleteKey) !== needed))
      throw new Refusal(
        'trader_record.delete_key_wrong',
        `Only whoever made this record can delete it, in the browser it was made in.${app.settings.keepDays === null ? '' : ` It also goes by itself, once nobody has opened it for ${app.settings.keepDays} days.`}`,
      );
    const deleted = await jobs.remove(String(id), String(address));
    if (deleted === null) throw new Refusal('trader_record.record_not_found', 'There is no such record.');
    return deleted;
  });

  serve(calls.RECORD_EVENTS, async ({ params, query }) => {
    const row = await ready(params.id);
    const cursor = query.cursor ?? '0';
    if (!/^\d{1,9}$/.test(cursor)) throw new Refusal('trader_record.cursor_invalid', 'Use the "next" of the page before.');
    const rows =
      await sql`SELECT seq, event FROM record_events WHERE content_id = ${row.content_id} AND seq > ${Number(cursor)} ORDER BY seq LIMIT ${PAGE + 1}`;
    const page = rows.slice(0, PAGE);
    return { events: page.map((r): calls.RecordEvent => r.event), next: rows.length > PAGE ? String(page.at(-1)?.seq) : null };
  });

  const fileOf = async (row: Awaited<ReturnType<typeof rowOf>>, wanted: string | undefined) => {
    const format = calls.fileFormatSchema.safeParse(wanted);
    if (!format.success) throw new Refusal('trader_record.format_unknown', 'Add ?format=csv or ?format=pdf.');
    const [file] =
      await sql`SELECT bytes, sha256, key_id FROM record_files WHERE content_id = ${row.content_id} AND format = ${format.data}`;
    if (file === undefined) throw new Error(`record ${String(row.id)} has no ${format.data}`);
    return {
      format: format.data,
      bytes: file.bytes,
      sha256: String(file.sha256),
      keyId: file.key_id === null ? null : String(file.key_id),
    };
  };
  const sendFile = (
    reply: FastifyReply,
    { file, row, name }: { file: { format: calls.FileFormat; bytes: Buffer }; row: Record<string, unknown>; name: string },
  ): FastifyReply =>
    reply
      .type(file.format === 'csv' ? 'text/csv; charset=utf-8' : 'application/pdf')
      .header(
        'content-disposition',
        `attachment; filename="${name}-${String(row.address).slice(0, 8)}-${dayOf(row.from_ms)}-to-${dayOf(row.to_ms)}.${file.format}"`,
      )
      .header('x-content-type-options', 'nosniff')
      .send(file.bytes);

  serve(calls.RECORD_FILE, async ({ params, query }, reply) => {
    const row = await ready(params.id);
    const { noFile }: calls.RecordResult = row.result;
    if (noFile) throw new Refusal(noFile.code, noFile.says);
    const file = await fileOf(row, query.format);
    if (file.keyId === null) throw new Error(`record ${String(row.id)} says it is signed, and its file is not`);
    reply.header('x-content-sha256', file.sha256).header('x-signing-key', file.keyId);
    return sendFile(reply, { file, row, name: `${file.keyId.startsWith('TEST-') ? 'TEST-' : ''}traders-record` });
  });

  serve(calls.RECORD_OVERVIEW, async ({ params, query }, reply) => {
    const row = await ready(params.id);
    if (row.result.overviews.length === 0) throw new Refusal('trader_record.no_overview', 'This record is signed. Take the signed file.');
    return sendFile(reply, { file: await fileOf(row, query.format), row, name: 'NOT-SIGNED-overview' });
  });

  serve(calls.VERIFY_KEY, async () => ({
    keys:
      app.signer === null
        ? []
        : [
            {
              keyId: app.signer.keyId,
              label: app.signer.label,
              test: app.signer.test,
              algorithm: 'Ed25519' as const,
              publicKeyPem: app.signer.publicKeyPem,
            },
          ],
    how: 'The last line of a file is its signature: Ed25519, in hex, over every byte before that line. Send the file as base64 to POST /v1/verify, or check it yourself with the public key.',
  }));

  serve(
    calls.VERIFY_FILE,
    async ({ input }) => checkFile(Buffer.from(input.fileBase64, 'base64'), [...(app.signer === null ? [] : [app.signer]), EXAMPLE_KEY]),
    VERIFY_LIMIT,
  );
}
