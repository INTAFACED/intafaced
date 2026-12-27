import { z } from 'zod';
import { defineProcedure } from '@intafaced/contracts/procedure';
import {
  addressSchema,
  approvalSchema,
  configSchema,
  deliverySchema,
  fields,
  firmSchema,
  hexSchema,
  keySchema,
  listInputSchema,
  payoutSchema,
  payoutSummarySchema,
  receiptSchema,
  retrySchema,
  statementSchema,
  usdcAmountSchema,
  webhookSchema,
} from './schemas.js';

const service = 'svc-payout-desk';
/**
 * The edge does not know firm keys or approval links yet, so to it every call here is public. The service itself checks the firm key
 * (`x-payout-desk-key: pdk_test_...`, or the same as `Authorization: Bearer ...`), the wallet signature or the link code.
 */
const access = { caller: 'public' } as const;
const code = z.object({ code: z.string() });
const id = z.object({ id: z.string() });

/** Of what cannot be read at all. */
const INPUT = { 'payout_desk.input_invalid': 'BAD_REQUEST' } as const;
/** One caller gets only so many of these. */
const TOO_OFTEN = { 'payout_desk.too_many_sign_ins': 'TOO_MANY_REQUESTS' } as const;
const KEY = { 'payout_desk.key_invalid': 'UNAUTHORIZED', 'payout_desk.key_may_only_prepare': 'FORBIDDEN' } as const;
const SIGN_IN = { 'payout_desk.sign_in_invalid': 'UNAUTHORIZED' } as const;
const PAYOUT = { ...KEY, 'payout_desk.payout_not_found': 'NOT_FOUND' } as const;
const CHAIN = { 'payout_desk.chain_unavailable': 'SERVICE_UNAVAILABLE', 'payout_desk.not_up_to_date': 'SERVICE_UNAVAILABLE' } as const;
const LIST = { 'payout_desk.list_not_readable': 'BAD_REQUEST' } as const;

const WALLET = '0x1111111111111111111111111111111111111111';
const SIGNATURE = `0x${'11'.repeat(65)}`;
const LINES = { lines: [{ address: WALLET, amount: '12.5', name: 'Ada', reference: 'dec-1' }] };
const signedMessage = { message: z.string().min(1).max(2000), signature: hexSchema };

export const CONFIG_READ = defineProcedure({
  name: 'payout_desk.config.read',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/config',
  access,
  refusals: {},
  output: configSchema,
});

export const SIGN_IN_START = defineProcedure({
  name: 'payout_desk.sign_in.start',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/sign-in',
  access,
  refusals: {
    ...INPUT,
    ...TOO_OFTEN,
    ...CHAIN,
    'payout_desk.wallet_not_allowed': 'BAD_REQUEST',
    'payout_desk.not_a_safe_owner': 'FORBIDDEN',
    'payout_desk.second_approver_not_allowed': 'BAD_REQUEST',
    'payout_desk.limit_is_zero': 'BAD_REQUEST',
  },
  /**
   * `safe`: the firm's Safe, when `wallet` is only one of its owners. Without `settings` the signature can only sign in. With them it can
   * only set exactly these, and the message names every one. Null means none.
   */
  input: z.object({
    wallet: addressSchema,
    safe: addressSchema.optional(),
    settings: z
      .object({
        name: fields.label,
        secondApprover: addressSchema.nullable(),
        maxPerPerson: usdcAmountSchema.nullable(),
        maxPerPayout: usdcAmountSchema.nullable(),
      })
      .optional(),
  }),
  output: z.object({ message: z.string(), expiresAt: fields.instant }),
  samples: [
    { verdict: 'accept', input: { wallet: WALLET } },
    {
      verdict: 'accept',
      input: { wallet: WALLET, settings: { name: 'Firm', secondApprover: WALLET, maxPerPerson: '500', maxPerPayout: null } },
    },
    { verdict: 'refuse', input: { wallet: '0x1234' } },
  ],
});

export const FIRMS_OPEN = defineProcedure({
  name: 'payout_desk.firms.open',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/firms',
  access,
  refusals: {
    ...INPUT,
    ...TOO_OFTEN,
    ...SIGN_IN,
    ...CHAIN,
    'payout_desk.too_many_new_desks': 'TOO_MANY_REQUESTS',
    // With `accountsOnly`: the front door did not say who is signed in, or what it said has opened a desk already.
    'payout_desk.account_needed': 'FORBIDDEN',
  },
  input: z.object({ name: fields.label, ...signedMessage }),
  /** One firm per wallet; `name` counts only the first time. `sessionKey` works for 12 hours. */
  output: z.object({ firm: firmSchema, created: z.boolean(), sessionKey: z.string() }),
  samples: [
    { verdict: 'accept', input: { name: 'Test firm', message: 'sign in', signature: SIGNATURE } },
    { verdict: 'refuse', input: { name: '', message: 'sign in', signature: SIGNATURE } },
  ],
});

export const FIRM_READ = defineProcedure({
  name: 'payout_desk.firm.read',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/firm',
  access,
  refusals: KEY,
  /** `key` is the one that asks, so that whoever was given only a key knows what it may do and when it ends. Nothing about the others. */
  output: firmSchema.extend({
    /** The USDC in the firm's wallet now. Null when the network did not answer. */
    holds: fields.amountOut.nullable(),
    /**
     * What one approver was enough for and still counts: all that can still be paid, and what was paid in the last hour. With the next payout it
     * may come to less than `twoApproversFrom` of the settings, or a second person has to approve. Null when two approve anyway.
     */
    aloneUsed: fields.amountOut.nullable(),
    key: z.object({ scope: z.enum(['session', 'full', 'prepare']), expiresAt: fields.instant }),
  }),
});

export const FIRM_SETTINGS = defineProcedure({
  name: 'payout_desk.firm.settings',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/firm/settings',
  access,
  refusals: {
    ...INPUT,
    ...TOO_OFTEN,
    ...SIGN_IN,
    ...CHAIN,
    'payout_desk.firm_not_found': 'NOT_FOUND',
    'payout_desk.second_approver_not_allowed': 'BAD_REQUEST',
    'payout_desk.limit_is_zero': 'BAD_REQUEST',
  },
  /** Needs the wallet, not a key: a stolen key must not be able to remove the second approver. The settings are those of the message. */
  input: z.object(signedMessage),
  output: firmSchema,
  samples: [
    { verdict: 'accept', input: { message: 'm', signature: SIGNATURE } },
    { verdict: 'refuse', input: { message: 'm' } },
  ],
});

export const KEYS_CREATE = defineProcedure({
  name: 'payout_desk.keys.create',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/keys',
  access,
  refusals: { ...INPUT, ...KEY, 'payout_desk.key_needs_wallet': 'FORBIDDEN' },
  /**
   * A key for the firm's own server. `prepare`: may only add payouts and read the ones it added, and the retries of those without their
   * approvals. No key can ever pay. Only the `sessionKey` of a sign-in can make one. It ends after `days`, or earlier when the Safe
   * removes the owner who made it.
   */
  input: z.object({ scope: z.enum(['full', 'prepare']), revokeOthers: z.boolean(), days: z.number().int().min(1).max(366).default(90) }),
  output: z.object({ apiKey: z.string(), expiresAt: fields.instant }),
  samples: [
    { verdict: 'accept', input: { scope: 'prepare', revokeOthers: false } },
    { verdict: 'accept', input: { scope: 'full', revokeOthers: false, days: 30 } },
    { verdict: 'refuse', input: { scope: 'pay', revokeOthers: false } },
    { verdict: 'refuse', input: { scope: 'full', revokeOthers: false, days: 4000 } },
  ],
});

export const KEYS_LIST = defineProcedure({
  name: 'payout_desk.keys.list',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/keys',
  access,
  refusals: { ...KEY, 'payout_desk.key_needs_wallet': 'FORBIDDEN' },
  /** The keys and sign-ins of the firm that work now, the newest first. Only for the `sessionKey` of a sign-in. */
  output: z.object({ keys: z.array(keySchema) }),
});

export const KEY_SHUT = defineProcedure({
  name: 'payout_desk.keys.shut',
  service,
  transport: 'http',
  method: 'POST',
  /** `self` is the key that asks. */
  path: '/v1/keys/:id/shut',
  params: id,
  access,
  refusals: { ...INPUT, ...KEY, 'payout_desk.key_needs_wallet': 'FORBIDDEN', 'payout_desk.key_not_found': 'NOT_FOUND' },
  /** Every key may shut itself. Another one only the `sessionKey` of a sign-in, so that a stolen key cannot shut the firm out. */
  output: z.object({ shut: z.literal(true) }),
});

export const PAYOUTS_CREATE = defineProcedure({
  name: 'payout_desk.payouts.create',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/payouts',
  access,
  refusals: {
    ...INPUT,
    ...KEY,
    ...CHAIN,
    ...LIST,
    'payout_desk.idempotency_key_missing': 'BAD_REQUEST',
    'payout_desk.idempotency_key_reused': 'CONFLICT',
    'payout_desk.made_by_a_full_key': 'FORBIDDEN',
  },
  /**
   * Bad lines do not refuse the call: the payout is made as a `draft` and `problems` says what is wrong, so it can be fixed on the page
   * or with a new list. The same Idempotency-Key with the same body gives the same payout; another key makes another payout, so whoever
   * sends again always uses the key of the first time. For a key that may only prepare: what a key of its own kind made is handed over to it
   * only when that key was revoked or has ended. Until then it gets the payout without the approval.
   */
  input: z.object({ title: fields.label, list: listInputSchema }),
  output: payoutSchema,
  samples: [
    { verdict: 'accept', input: { title: 'December', list: LINES } },
    { verdict: 'accept', input: { title: 'December', list: { csv: 'address,amount\n0x,1' } } },
    { verdict: 'refuse', input: { title: 'December', list: { lines: [{ address: WALLET, amount: 12.5 }] } } },
  ],
});

export const PAYOUT_FIND = defineProcedure({
  name: 'payout_desk.payouts.find',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/payouts/find',
  access,
  refusals: {
    ...KEY,
    'payout_desk.idempotency_key_missing': 'BAD_REQUEST',
    'payout_desk.made_by_a_full_key': 'FORBIDDEN',
    'payout_desk.not_known': 'SERVICE_UNAVAILABLE',
  },
  /**
   * The payout that was made with this `Idempotency-Key` header by any key of the firm. Only reads. `payout: null` means that there is none
   * now, and never that a request which got no answer did nothing: it can still be on its way, or in work at another of our servers. So
   * whoever sends it again uses the same key. A new key would make a second payout. When we
   * cannot tell, the answer is the refusal `not_known`, never `null`: ask again. A key that may only prepare finds what keys of that kind
   * made, also one that was replaced since. For anything else it gets `made_by_a_full_key`. The approval link is there only for the key
   * that made the payout, or that took it over by sending the same request again.
   *
   * `retries` are all payouts that paid people of this one again, also those made from another retry, and those that were withdrawn.
   * Oldest first, whoever made them. Empty when `payout` is null. A person was paid in the end when their line says `paid` in the payout or
   * in one of these, and that is certain once that one is `final`. The firm can make another one at any time.
   */
  output: z.object({ payout: payoutSchema.nullable(), retries: z.array(retrySchema) }),
});

export const PAYOUT_CHANGE_LIST = defineProcedure({
  name: 'payout_desk.payouts.change_list',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/payouts/:id/list',
  params: id,
  access,
  refusals: {
    ...INPUT,
    ...PAYOUT,
    ...CHAIN,
    ...LIST,
    'payout_desk.list_locked': 'CONFLICT',
    'payout_desk.list_changed': 'CONFLICT',
    'payout_desk.not_possible_now': 'CONFLICT',
  },
  /**
   * `version` is the one being replaced. Approvals of it stop counting. Refused once the payout is on its way. When approval was asked for
   * before, the contract is asked first whether somebody has used one, and nothing is changed as long as it does not answer.
   */
  input: z.object({ version: z.number().int().positive(), list: listInputSchema }),
  output: payoutSchema,
  samples: [
    { verdict: 'accept', input: { version: 1, list: LINES } },
    { verdict: 'refuse', input: { list: LINES } },
  ],
});

export const PAYOUT_REQUEST = defineProcedure({
  name: 'payout_desk.payouts.request_approval',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/payouts/:id/request',
  params: id,
  access,
  refusals: {
    ...INPUT,
    ...PAYOUT,
    ...CHAIN,
    'payout_desk.list_changed': 'CONFLICT',
    'payout_desk.list_has_errors': 'CONFLICT',
    'payout_desk.warnings_not_accepted': 'CONFLICT',
    'payout_desk.pays_again': 'CONFLICT',
    'payout_desk.not_possible_now': 'CONFLICT',
  },
  /**
   * `acceptWarnings` is the number of warnings that were read. Another number means there are new ones: read them first.
   *
   * `payAgainFor`: needed when a problem has an `earlier`, so somebody was paid for the same thing or got the same amount before. It says in the firm's words what the new
   * payment is for, like "January 2027". One that these people were already paid for is refused, so the same list sent twice never pays twice.
   * Lines without a reference get one that is made of it.
   */
  input: z.object({
    version: z.number().int().positive(),
    acceptWarnings: z.number().int().nonnegative(),
    payAgainFor: z.string().max(60, 'Say it in at most 60 characters.').optional(),
  }),
  output: payoutSchema,
  samples: [
    { verdict: 'accept', input: { version: 1, acceptWarnings: 0 } },
    { verdict: 'accept', input: { version: 1, acceptWarnings: 3, payAgainFor: 'January 2027' } },
    { verdict: 'refuse', input: { version: 1 } },
  ],
});

export const PAYOUT_WITHDRAW = defineProcedure({
  name: 'payout_desk.payouts.withdraw',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/payouts/:id/withdraw',
  params: id,
  access,
  refusals: { ...INPUT, ...PAYOUT, 'payout_desk.not_possible_now': 'CONFLICT' },
  output: payoutSchema,
});

export const PAYOUT_TAKE_UP = defineProcedure({
  name: 'payout_desk.payouts.take_up',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/payouts/:id/take-up',
  params: id,
  access,
  /**
   * Goes on with a withdrawn payout: a draft again, with the same list as a new version that nobody has approved. Whatever was signed for it
   * before, only one of its lists can ever be paid. Refused once it is `closed`.
   */
  refusals: { ...INPUT, ...PAYOUT, ...CHAIN, 'payout_desk.not_possible_now': 'CONFLICT' },
  output: payoutSchema,
});

export const PAYOUT_RETRY = defineProcedure({
  name: 'payout_desk.payouts.retry_returned',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/payouts/:id/retry',
  params: id,
  access,
  refusals: { ...INPUT, ...PAYOUT, ...CHAIN, 'payout_desk.nothing_came_back': 'CONFLICT', 'payout_desk.not_possible_now': 'CONFLICT' },
  /** A new draft with the lines that came back, once the payout is final. Asking again gives the same one. */
  output: payoutSchema,
});

export const PAYOUTS_LIST = defineProcedure({
  name: 'payout_desk.payouts.list',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/payouts',
  access,
  refusals: KEY,
  /** The newest 100. */
  output: z.object({ payouts: z.array(payoutSummarySchema) }),
});

export const PAYOUT_READ = defineProcedure({
  name: 'payout_desk.payouts.read',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/payouts/:id',
  params: id,
  access,
  refusals: PAYOUT,
  output: payoutSchema,
});

export const PAYOUT_STATEMENT = defineProcedure({
  name: 'payout_desk.payouts.statement',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/payouts/:id/statement',
  params: id,
  access,
  refusals: { ...PAYOUT, ...CHAIN, 'payout_desk.not_paid_yet': 'CONFLICT' },
  output: statementSchema,
});

/** The statement as a CSV file. It answers with the file itself; `output` describes what the headers say about it. */
export const PAYOUT_STATEMENT_FILE = defineProcedure({
  name: 'payout_desk.payouts.statement_file',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/payouts/:id/statement.csv',
  params: id,
  access,
  refusals: { ...PAYOUT, ...CHAIN, 'payout_desk.not_paid_yet': 'CONFLICT' },
  output: z.object({ contentType: z.literal('text/csv; charset=utf-8'), fileName: z.string() }),
});

export const PAYOUT_TRANSACTION = defineProcedure({
  name: 'payout_desk.payouts.transaction',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/payouts/:id/transaction',
  params: id,
  access,
  refusals: { ...PAYOUT, 'payout_desk.not_possible_now': 'CONFLICT' },
  /** The approved payout as a call that any wallet can send, so the firm never depends on our relayer. */
  output: z.object({ chainId: z.number().int(), to: addressSchema, data: z.string().regex(/^0x[0-9a-f]+$/) }),
});

export const APPROVAL_READ = defineProcedure({
  name: 'payout_desk.approvals.read',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/approvals/:code',
  params: code,
  access,
  refusals: { 'payout_desk.approval_not_found': 'NOT_FOUND' },
  output: approvalSchema,
});

export const APPROVAL_SIGN = defineProcedure({
  name: 'payout_desk.approvals.sign',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/approvals/:code',
  params: code,
  access,
  refusals: {
    ...INPUT,
    ...CHAIN,
    'payout_desk.approval_not_found': 'NOT_FOUND',
    'payout_desk.list_changed': 'CONFLICT',
    'payout_desk.not_possible_now': 'CONFLICT',
    'payout_desk.not_an_approver': 'FORBIDDEN',
    'payout_desk.signature_invalid': 'BAD_REQUEST',
    'payout_desk.too_many_wrong_approvals': 'TOO_MANY_REQUESTS',
    'payout_desk.too_many_at_once': 'TOO_MANY_REQUESTS',
  },
  /** `version` is the list the approver looked at. Sending the same approval again changes nothing. */
  input: z.object({ version: z.number().int().positive(), wallet: addressSchema, signature: hexSchema }),
  output: approvalSchema,
  samples: [
    { verdict: 'accept', input: { version: 1, wallet: WALLET, signature: SIGNATURE } },
    { verdict: 'refuse', input: { version: 1, wallet: WALLET, signature: '0x' } },
  ],
});

export const RECEIPT_READ = defineProcedure({
  name: 'payout_desk.receipts.read',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/receipts/:code',
  params: code,
  access,
  refusals: { 'payout_desk.receipt_not_found': 'NOT_FOUND' },
  output: receiptSchema,
});

export const WEBHOOKS_CREATE = defineProcedure({
  name: 'payout_desk.webhooks.create',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/webhooks',
  access,
  refusals: { ...INPUT, ...KEY, 'payout_desk.webhook_address_refused': 'BAD_REQUEST', 'payout_desk.too_many_webhooks': 'CONFLICT' },
  input: z.object({ url: z.string().min(8).max(500) }),
  /** The same address again returns the same endpoint and secret. */
  output: z.object({ id: fields.id, url: z.string(), secret: z.string() }),
  samples: [
    { verdict: 'accept', input: { url: 'https://firm.example/hooks' } },
    { verdict: 'refuse', input: { url: '' } },
  ],
});

export const WEBHOOKS_LIST = defineProcedure({
  name: 'payout_desk.webhooks.list',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/webhooks',
  access,
  refusals: KEY,
  output: z.object({ webhooks: z.array(webhookSchema) }),
});

export const WEBHOOK_REMOVE = defineProcedure({
  name: 'payout_desk.webhooks.remove',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/webhooks/:id/remove',
  params: id,
  access,
  refusals: { ...INPUT, ...KEY, 'payout_desk.key_needs_wallet': 'FORBIDDEN', 'payout_desk.webhook_not_found': 'NOT_FOUND' },
  /** Nothing is sent there from now on, not even what still waits. Only for the `sessionKey` of a sign-in, so that nobody can silence it. */
  output: z.object({ removed: z.literal(true) }),
});

export const WEBHOOK_DELIVERIES = defineProcedure({
  name: 'payout_desk.webhook_deliveries.list',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/webhook-deliveries',
  access,
  refusals: KEY,
  /** The newest 100. */
  output: z.object({ deliveries: z.array(deliverySchema) }),
});

export const WEBHOOK_RESEND = defineProcedure({
  name: 'payout_desk.webhook_deliveries.resend',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/webhook-deliveries/:id/resend',
  params: id,
  access,
  refusals: { ...INPUT, ...KEY, 'payout_desk.delivery_not_found': 'NOT_FOUND' },
  output: deliverySchema,
});
