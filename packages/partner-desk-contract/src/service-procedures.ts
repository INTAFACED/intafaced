import { z } from 'zod';
import { defineProcedure } from '@intafaced/contracts/procedure';
import { groupPageChangeSchema, groupPageSchema, ledGroupSchema } from '@intafaced/contracts/trade-group-page';
import { refusalsOf } from './refusals.js';
import { addressString, groupName, instantString, leaderName, recipientSchema, unsignedDecimalString, uuidString } from './schemas.js';

const tenthsOfABasisPoint = z.number().int().min(1).max(100);

/** What an order of this account carries: the terms its owner said yes to last, never newer ones that still wait for a yes. */
export const deskTermsSchema = z.object({
  deskId: uuidString,
  version: z.number().int().positive(),
  builder: addressString,
  /** The most this member agreed to pay, in tenths of a basis point. An order never carries more. */
  agreedMaxTenthsBp: tenthsOfABasisPoint,
  recipients: z.array(recipientSchema).min(1).max(5),
});
export type DeskTerms = z.output<typeof deskTermsSchema>;

/** INTAFACED's own desk asks this for every order, so it reads two rows and never asks the exchange. */
export const PARTNER_DESK_TERMS_OF_ACCOUNT = defineProcedure({
  name: 'partnerDesk.service.termsOfAccount',
  service: 'svc-partner-desk',
  transport: 'http',
  method: 'POST',
  path: '/internal/desk-terms',
  access: { caller: 'service', callers: ['svc-trade'] },
  refusals: refusalsOf('request.invalid', 'service.required', 'service.not_allowed'),
  /** `at`: who was a member at that moment. Without it, who is one now. */
  input: z.object({ account: addressString, at: instantString.optional() }),
  output: z.object({ account: addressString, terms: deskTermsSchema.nullable() }),
  samples: [
    { verdict: 'accept', input: { account: '0x1111111111111111111111111111111111111111' } },
    { verdict: 'refuse', input: { account: '0x1' } },
  ],
});

export const orderPlacedElsewhereSchema = z.object({
  cloid: z.string().regex(/^0x[0-9a-f]{32}$/),
  /** The exchange's own number. Null: it said nothing yet, or named none. */
  venueOrderId: z
    .string()
    .regex(/^\d{1,20}$/)
    .nullable(),
  coin: z.string().min(1).max(64),
  side: z.enum(['buy', 'sell']),
  size: unsignedDecimalString,
  limitPrice: unsignedDecimalString,
  tif: z.enum(['Gtc', 'Ioc', 'Alo']),
  reduceOnly: z.boolean(),
  /** `unknown`: it was sent, and no clear answer came. Then this service asks the exchange itself. */
  outcome: z.enum(['accepted', 'unknown']),
});

/**
 * Orders that carried a desk's split and went out from somewhere else. This service never sends them: it only follows them at the exchange, so
 * that the money they pay has its trade in the statement. The same order can be told any number of times.
 */
export const PARTNER_DESK_PLACED_ELSEWHERE = defineProcedure({
  name: 'partnerDesk.service.placedElsewhere',
  service: 'svc-partner-desk',
  transport: 'http',
  method: 'POST',
  path: '/internal/orders-placed-elsewhere',
  access: { caller: 'service', callers: ['svc-trade'] },
  refusals: refusalsOf('request.invalid', 'service.required', 'service.not_allowed', 'order.terms_unknown', 'order.other_exchange'),
  input: z.object({
    /** Where they went. This service reads one exchange and no other, so an order from anywhere else is refused: it isn't one of its orders. */
    network: z.enum(['hyperliquid-testnet', 'intafaced-practice']),
    /** Who said yes to the terms, and the account that trades: the same one, or a sub-account of theirs. */
    member: addressString,
    account: addressString,
    deskId: uuidString,
    termsVersion: z.number().int().positive(),
    /** The fee that was signed. It can be lower than the desk's. */
    feeTenthsBp: tenthsOfABasisPoint,
    nonce: z.string().regex(/^\d{1,16}$/),
    /** Before the order can have reached the exchange, and when the exchange stops taking it. */
    preparedAt: instantString,
    expiresAt: instantString,
    orders: z.array(orderPlacedElsewhereSchema).min(1).max(20),
  }),
  output: z.object({ recorded: z.number().int(), known: z.number().int() }),
  samples: [
    {
      verdict: 'accept',
      input: {
        network: 'hyperliquid-testnet',
        member: '0x1111111111111111111111111111111111111111',
        account: '0x1111111111111111111111111111111111111111',
        deskId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        termsVersion: 1,
        feeTenthsBp: 25,
        nonce: '1766750000000',
        preparedAt: '2026-12-26T12:00:00.000Z',
        expiresAt: '2026-12-26T12:01:00.000Z',
        orders: [
          {
            cloid: '0x11111111111111111111111111111111',
            venueOrderId: '7',
            coin: 'BTC',
            side: 'buy',
            size: '0.01',
            limitPrice: '45000',
            tif: 'Ioc',
            reduceOnly: false,
            outcome: 'accepted',
          },
        ],
      },
    },
    { verdict: 'refuse', input: { network: 'hyperliquid' } },
  ],
});
/** The part of a leader's link that names the group. */
const codeString = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);

/** A group as INTAFACED's app shows it: to somebody who has its link, or to its member. `terms` are those this person joins on, or said yes to. */
export const groupInAppSchema = z.object({
  code: codeString,
  name: z.string().min(1).max(80),
  ledBy: z.string().min(1).max(80).nullable(),
  /** The leader's wallet: a name can be made up, this can't. */
  leader: z.string().regex(/^0x[0-9a-f]{40}$/),
  terms: deskTermsSchema,
});
export type GroupInApp = z.output<typeof groupInAppSchema>;
const groupAnswer = z.object({ group: groupInAppSchema.nullable() });
const ofSvcTrade = {
  service: 'svc-partner-desk',
  transport: 'http',
  method: 'POST',
  access: { caller: 'service', callers: ['svc-trade'] },
} as const;

/** What a leader's link leads to. Null: to no group, or to one that is closed. */
export const PARTNER_DESK_GROUP_BY_CODE = defineProcedure({
  ...ofSvcTrade,
  name: 'partnerDesk.service.groupByCode',
  path: '/internal/group-by-code',
  refusals: refusalsOf('request.invalid', 'service.required', 'service.not_allowed'),
  input: z.object({ code: codeString }),
  output: groupAnswer,
  samples: [
    { verdict: 'accept', input: { code: 'F3VgSKeCTZf1anc5' } },
    { verdict: 'refuse', input: { code: 'a b' } },
  ],
});

/** The group this wallet trades in, with the way back to it. */
export const PARTNER_DESK_GROUP_OF_ACCOUNT = defineProcedure({
  ...ofSvcTrade,
  name: 'partnerDesk.service.groupOfAccount',
  path: '/internal/group-of-account',
  refusals: refusalsOf('request.invalid', 'service.required', 'service.not_allowed'),
  input: z.object({ account: addressString }),
  output: groupAnswer,
  samples: [
    { verdict: 'accept', input: { account: '0x1111111111111111111111111111111111111111' } },
    { verdict: 'refuse', input: { account: '0x1' } },
  ],
});

/**
 * Somebody who is signed in to the app joins with the wallet they trade with there. svc-trade answers for both: that the wallet is theirs, and that
 * it has signed the most a trade may pay us. The same words again change nothing.
 */
export const PARTNER_DESK_JOIN_FROM_APP = defineProcedure({
  ...ofSvcTrade,
  name: 'partnerDesk.service.joinFromApp',
  path: '/internal/group-join',
  refusals: refusalsOf(
    'request.invalid',
    'service.required',
    'service.not_allowed',
    'invite.not_found',
    'invite.terms_changed',
    'member.earns_from_desk',
    'member.already_in_a_desk',
  ),
  input: z.object({
    account: addressString,
    code: codeString,
    /** Of the split that they read. */
    version: z.number().int().positive(),
    /** What the wallet signed. An order never carries more, whatever the group's terms say. */
    agreedMaxTenthsBp: tenthsOfABasisPoint,
  }),
  output: groupAnswer,
  samples: [
    {
      verdict: 'accept',
      input: { account: '0x1111111111111111111111111111111111111111', code: 'F3VgSKeCTZf1anc5', version: 1, agreedMaxTenthsBp: 5 },
    },
    { verdict: 'refuse', input: { account: '0x1111111111111111111111111111111111111111', code: 'F3VgSKeCTZf1anc5', version: 0 } },
  ],
});

/** Ends this membership and no other. The answer is the group they are in after it. */
export const PARTNER_DESK_LEAVE_FROM_APP = defineProcedure({
  ...ofSvcTrade,
  name: 'partnerDesk.service.leaveFromApp',
  path: '/internal/group-leave',
  refusals: refusalsOf('request.invalid', 'service.required', 'service.not_allowed'),
  input: z.object({ account: addressString, code: codeString }),
  output: groupAnswer,
  samples: [
    { verdict: 'accept', input: { account: '0x1111111111111111111111111111111111111111', code: 'F3VgSKeCTZf1anc5' } },
    { verdict: 'refuse', input: { code: 'F3VgSKeCTZf1anc5' } },
  ],
});

export type OrdersPlacedElsewhere = z.output<typeof PARTNER_DESK_PLACED_ELSEWHERE.input>;

/** The part of the app's fee that a leader gets where nothing else was agreed, out of 100,000. Some leaders have another one. Null: the owner hasn't set it. */
export const PARTNER_DESK_LEADERS_PART = defineProcedure({
  ...ofSvcTrade,
  name: 'partnerDesk.service.leadersPart',
  path: '/internal/leaders-part',
  refusals: refusalsOf('request.invalid', 'service.required', 'service.not_allowed'),
  input: z.object({}),
  output: z.object({ usual: z.number().int().min(0).max(100_000).nullable() }),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 'all' },
  ],
});

const ofAccount = { account: '0x1111111111111111111111111111111111111111', code: 'F3VgSKeCTZf1anc5' } as const;

/** The groups this wallet leads, and none that is closed. */
export const PARTNER_DESK_GROUPS_LED = defineProcedure({
  ...ofSvcTrade,
  name: 'partnerDesk.service.groupsLed',
  path: '/internal/groups-led',
  refusals: refusalsOf('request.invalid', 'service.required', 'service.not_allowed'),
  input: z.object({ account: addressString }),
  output: z.object({ led: z.array(ledGroupSchema).max(50) }),
  samples: [
    { verdict: 'accept', input: { account: ofAccount.account } },
    { verdict: 'refuse', input: {} },
  ],
});

/** Somebody starts a group inside the app. The leader's whole part goes to their own wallet; they share it out on the Partner desk. */
export const PARTNER_DESK_START_FROM_APP = defineProcedure({
  ...ofSvcTrade,
  name: 'partnerDesk.service.startFromApp',
  path: '/internal/group-start',
  refusals: refusalsOf(
    'request.invalid',
    'service.required',
    'service.not_allowed',
    'owner.app_fee_unset',
    'owner.leader_share_unset',
    'owner.early_share_unset',
    'owner.early_most_unset',
    'owner.early_days_unset',
    'owner.builder_unset',
    'account.not_on_venue',
    'desk.name_taken',
    'desk.name_not_yours',
    'desk.name_someone_elses',
    'venue.unavailable',
  ),
  input: z.object({ account: addressString, name: groupName, ledBy: leaderName.nullable() }),
  output: z.object({ group: ledGroupSchema }),
  samples: [
    { verdict: 'accept', input: { account: ofAccount.account, name: 'Night desk', ledBy: null } },
    { verdict: 'refuse', input: { account: ofAccount.account, name: '', ledBy: null } },
  ],
});

const pageAnswer = z.object({
  page: groupPageSchema.nullable(),
  /** The leader's wallet, whose results the page shows where they switched that on. */
  leader: addressString.nullable(),
});
/** The page of a group, for its leader and for whoever is a member now. Null to everybody else, whether there is such a group or not. */
export const PARTNER_DESK_GROUP_PAGE = defineProcedure({
  ...ofSvcTrade,
  name: 'partnerDesk.service.groupPage',
  path: '/internal/group-page',
  refusals: refusalsOf('request.invalid', 'service.required', 'service.not_allowed'),
  input: z.object({ account: addressString, code: codeString }),
  output: pageAnswer,
  samples: [
    { verdict: 'accept', input: ofAccount },
    { verdict: 'refuse', input: { account: ofAccount.account } },
  ],
});

/** Its leader changes it. To everybody else, a member too, there is no such group. The same change again changes nothing. */
export const PARTNER_DESK_CHANGE_GROUP_PAGE = defineProcedure({
  ...ofSvcTrade,
  name: 'partnerDesk.service.changeGroupPage',
  path: '/internal/group-page-change',
  refusals: refusalsOf('request.invalid', 'service.required', 'service.not_allowed', 'desk.not_found', 'page.changed'),
  input: z.object({ account: addressString, code: codeString, version: z.number().int().nonnegative(), change: groupPageChangeSchema }),
  output: pageAnswer,
  checks: {
    holds_together: { at: 'input.change', says: 'each market, session and scan stands there once, and every panel of a desk in one place' },
  },
  samples: [
    { verdict: 'accept', input: { ...ofAccount, version: 0, change: { markets: ['BTC-PERP'] } } },
    { verdict: 'refuse', by: 'holds_together', input: { ...ofAccount, version: 0, change: { markets: ['BTC-PERP', 'BTC-PERP'] } } },
  ],
});
