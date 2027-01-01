import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';

const base = { service: 'svc-notify', module: 'notify', transport: 'trpc' } as const;
const READ = { caller: 'scope', scope: 'notify:read', module: 'notify' } as const;
const WRITE = { caller: 'scope', scope: 'notify:write', module: 'notify' } as const;
/** Warnings about money go there: only the person says where to, and when no longer. */
const OWN_HAND = { ...WRITE, keys: 'never' } as const;

export const NOTIFY_TELEGRAM_OFF_REASON = z.enum(['notify.telegram_token_unset', 'notify.out_of_app_off']);

const decimal = z.string().regex(/^\d+(\.\d+)?$/);

export const NOTIFY_TELEGRAM_LINK_CODE_MINUTES = 5;

const bot = z.string().max(64).nullable();
const test = z.boolean();

export const notifyTelegramStatusSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('off'), reason: NOTIFY_TELEGRAM_OFF_REASON }).strict(),
  z.object({ state: z.literal('unlinked'), bot, test, profitTarget: decimal.nullable() }).strict(),
  z
    .object({
      state: z.literal('linked'),
      bot,
      test,
      linkedAt: z.string().datetime(),
      handle: z.string().max(64).nullable(),
      profitTarget: decimal.nullable(),
      /** Telegram refuses our messages to this chat, until they write to the bot or let it back in. */
      lost: z.literal(true).optional(),
    })
    .strict(),
]);
export type NotifyTelegramStatus = z.infer<typeof notifyTelegramStatusSchema>;

const OFF = { 'notify.telegram_token_unset': 'PRECONDITION_FAILED', 'notify.out_of_app_off': 'PRECONDITION_FAILED' } as const;

export const NOTIFY_TELEGRAM_STATUS = defineProcedure({
  ...base,
  name: 'notify.telegram.status',
  kind: 'query',
  path: 'telegram.status',
  access: READ,
  refusals: {},
  input: NO_INPUT,
  output: notifyTelegramStatusSchema,
  samples: [{ verdict: 'accept' }],
});

export const NOTIFY_TELEGRAM_LINK_CODE = defineProcedure({
  ...base,
  name: 'notify.telegram.linkCode',
  kind: 'mutation',
  path: 'telegram.linkCode',
  access: OWN_HAND,
  refusals: OFF,
  input: NO_INPUT,
  /** `link` opens the bot with the code in hand. Null while we can't read the bot's name: then they send `command` themselves. */
  output: z
    .object({ code: z.string().min(16), command: z.string(), link: z.string().url().nullable(), expiresAt: z.string().datetime() })
    .strict(),
  samples: [{ verdict: 'accept' }],
});

export const NOTIFY_TELEGRAM_UNLINK = defineProcedure({
  ...base,
  name: 'notify.telegram.unlink',
  kind: 'mutation',
  path: 'telegram.unlink',
  access: OWN_HAND,
  refusals: {},
  input: NO_INPUT,
  output: z.object({ unlinked: z.boolean() }).strict(),
  samples: [{ verdict: 'accept' }],
});

export const NOTIFY_TELEGRAM_SET_PROFIT_TARGET = defineProcedure({
  ...base,
  name: 'notify.telegram.setProfitTarget',
  kind: 'mutation',
  path: 'telegram.setProfitTarget',
  access: OWN_HAND,
  refusals: { 'notify.telegram_target_invalid': 'BAD_REQUEST' },
  input: z.object({ target: z.string().max(40).nullable() }).strict(),
  output: z.object({ profitTarget: decimal.nullable() }).strict(),
  samples: [
    { verdict: 'accept', input: { target: '250' } },
    { verdict: 'accept', input: { target: null } },
    { verdict: 'refuse', input: { target: 250 } },
  ],
});
