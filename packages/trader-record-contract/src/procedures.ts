import { z } from 'zod';
import { defineProcedure } from '@intafaced/contracts/procedure';
import {
  addressSchema,
  deletedSchema,
  deleteKeySchema,
  eventSchema,
  fileFormatSchema,
  instantSchema,
  madeRecordSchema,
  paceSchema,
  publicKeySchema,
  recordSchema,
  verificationSchema,
} from './schemas.js';

const service = 'svc-trader-record';
/** Everything here is public data about a public address. The service limits how much one caller may ask for. */
const access = { caller: 'public' } as const;
const id = z.object({ id: z.string() });
const RECORD = { 'trader_record.record_not_found': 'NOT_FOUND' } as const;
const FINISHED = { ...RECORD, 'trader_record.record_not_ready': 'CONFLICT' } as const;

/** People read these, so none of them names a field or shows a pattern. */
const NOT_UNDERSTOOD = 'We did not understand this request.';
/** Made up. */
const ADDRESS = `0x${'12345678'.repeat(5)}`;
/** Of every call that takes something. Outside a call there are two more: `trader_record.not_found` and `trader_record.internal`. */
const INVALID = { 'trader_record.input_invalid': 'BAD_REQUEST' } as const;

export const RECORDS_CREATE = defineProcedure({
  name: 'trader_record.records.create',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/records',
  access,
  refusals: {
    ...INVALID,
    'trader_record.idempotency_key_missing': 'BAD_REQUEST',
    'trader_record.idempotency_key_reused': 'CONFLICT',
    /** Whoever runs the service has not said how much of the exchange's limit it may use, so it asks the exchange nothing. */
    'trader_record.exchange_share_unset': 'PRECONDITION_FAILED',
    'trader_record.too_many_requests': 'TOO_MANY_REQUESTS',
    'trader_record.busy': 'SERVICE_UNAVAILABLE',
    'trader_record.too_many_followed': 'CONFLICT',
    'trader_record.from_in_future': 'BAD_REQUEST',
  },
  /**
   * `from`: start the rows at the first midnight (UTC) at or after this moment. It can only shorten a record that holds, never make one
   * hold. Left out, the record starts as early as it can be confirmed.
   * `follow`: keep storing new trades, so that a later record stays complete after the venue forgets them. That is a wish of this record:
   * the address is followed as long as one of its records wants it.
   *
   * Everybody who asks gets a record of their own, also for an address that somebody else has asked for. Nobody has an account here, so only
   * the `Idempotency-Key` header says whether it is the same request again: 32 to 128 visible characters, a new random one for every new
   * record. The same one with the same body gives the same record, however late.
   *
   * The answer has `deleteKey`, and it is the only one that does. Whoever has just the link reads the record and can't delete it.
   */
  input: z.object(
    {
      address: addressSchema,
      from: instantSchema.optional(),
      follow: z.boolean({ error: 'Whether to keep following it has to be true or false.' }).optional(),
    },
    { error: NOT_UNDERSTOOD },
  ),
  output: madeRecordSchema,
  samples: [
    { verdict: 'accept', input: { address: ADDRESS } },
    { verdict: 'accept', input: { address: ADDRESS, from: '2026-12-01T00:00:00Z', follow: true } },
    { verdict: 'refuse', input: { address: '0x1234' } },
    { verdict: 'refuse', input: { address: ADDRESS, from: 'yesterday' } },
  ],
});

export const PACE = defineProcedure({
  name: 'trader_record.pace',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/pace',
  access,
  output: paceSchema,
});

export const RECORD_READ = defineProcedure({
  name: 'trader_record.record.read',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/records/:id',
  params: id,
  access,
  refusals: RECORD,
  output: recordSchema,
});

/**
 * Deletes a record, and with the last one of an address everything we have read about it. What is being read only for it stops. It can't be
 * undone. Nobody has an account here, so it takes the key that came with the answer when the record was made. One that was made before there
 * were such keys says `deletedBy: 'link'`, and its id is enough. A file that was signed stays genuine, because the check goes by its bytes
 * and our key.
 */
export const RECORD_DELETE = defineProcedure({
  name: 'trader_record.record.delete',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/records/:id/delete',
  params: id,
  access,
  refusals: { ...INVALID, ...RECORD, 'trader_record.delete_key_wrong': 'FORBIDDEN' },
  input: z.strictObject({ deleteKey: deleteKeySchema.optional() }, { error: NOT_UNDERSTOOD }),
  output: deletedSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'accept', input: { deleteKey: '0a'.repeat(32) } },
    { verdict: 'refuse', input: { deleteKey: 'the link' } },
    { verdict: 'refuse', input: { address: ADDRESS } },
  ],
});

/** Query: `cursor`, the `next` of the page before. */
export const RECORD_EVENTS = defineProcedure({
  name: 'trader_record.record.events',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/records/:id/events',
  params: id,
  access,
  refusals: { ...FINISHED, 'trader_record.cursor_invalid': 'BAD_REQUEST' },
  output: z.object({ events: z.array(eventSchema), next: z.string().nullable() }),
});

/**
 * Query: `format`, csv or pdf. Answers with the signed file itself; `output` describes what the headers say about it. The unsigned
 * overview has a call of its own, so that nobody gets one while asking for the other.
 */
export const RECORD_FILE = defineProcedure({
  name: 'trader_record.record.file',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/records/:id/file',
  params: id,
  access,
  refusals: {
    ...FINISHED,
    'trader_record.format_unknown': 'BAD_REQUEST',
    'trader_record.not_signable': 'CONFLICT',
    'trader_record.signing_key_unset': 'PRECONDITION_FAILED',
  },
  output: z.object({ format: fileFormatSchema, sha256: z.string(), keyId: z.string() }),
});

/** Query: `format`, csv or pdf. The figures of a record that cannot be signed. It carries no signature and says so everywhere. */
export const RECORD_OVERVIEW = defineProcedure({
  name: 'trader_record.record.overview',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/records/:id/unsigned-overview',
  params: id,
  access,
  refusals: { ...FINISHED, 'trader_record.format_unknown': 'BAD_REQUEST', 'trader_record.no_overview': 'NOT_FOUND' },
  output: z.object({ format: fileFormatSchema, signed: z.literal(false) }),
});

export const VERIFY_KEY = defineProcedure({
  name: 'trader_record.verify.key',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/verify',
  access,
  output: z.object({ keys: z.array(publicKeySchema), how: z.string() }),
});

export const VERIFY_FILE = defineProcedure({
  name: 'trader_record.verify.file',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/verify',
  access,
  refusals: {
    ...INVALID,
    'trader_record.file_too_large': 'PAYLOAD_TOO_LARGE',
    'trader_record.too_many_requests': 'TOO_MANY_REQUESTS',
    'trader_record.busy': 'SERVICE_UNAVAILABLE',
  },
  input: z.object(
    {
      fileBase64: z.base64({ error: 'The file did not arrive whole. Choose it again.' }).min(1, { error: 'This file is empty.' }),
    },
    { error: NOT_UNDERSTOOD },
  ),
  output: verificationSchema,
  samples: [
    { verdict: 'accept', input: { fileBase64: 'aGVsbG8=' } },
    { verdict: 'refuse', input: { fileBase64: '' } },
  ],
});
