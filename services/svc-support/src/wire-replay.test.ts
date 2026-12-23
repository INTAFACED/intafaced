import { createHmac } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AnyProcedure, AnyRouter } from '@trpc/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Principal, Scope } from '@intafaced/auth';
import {
  createBankScamTransferClient,
  createEdgeContext,
  encodePrincipal,
  procedureCallers,
  signPrincipalHeader,
} from '@intafaced/contracts';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { createIdentityApprovalClient } from './action-approval-consume.js';
import { createAccountStateClient } from './account-state.js';
import { SqlAttachmentSettingsBook } from './attachment-settings.js';
import { UNCONFIGURED_ATTACHMENTS } from './attachments.js';
import { createIdentityLayoutsClient, createNotifyChartsClient } from './charts-lookup.js';
import { NO_CHAT_MAIL } from './chat-email.js';
import { SqlChatBook, SupportChat, createChatProfileClient } from './chat.js';
import { SqlContactBook } from './contact-channels.js';
import { SqlGroupBook } from './desk-groups.js';
import { DeskMacros, SqlMacroBook } from './desk-macros.js';
import { SqlPropertiesBook } from './desk-properties.js';
import { DeskRouting, SqlRoutingBook } from './desk-routing.js';
import { SqlStaffBook } from './desk-staff.js';
import { SqlViewBook } from './desk-views.js';
import { GuestRequests } from './guest-requests.js';
import { createGuestVerificationClient } from './guest-verification-client.js';
import { SqlHelpCentreBook } from './help-centre.js';
import { createSupportHttpApp } from './http-app.js';
import { KbAuthoring } from './kb-authoring.js';
import { SqlKbLibraryBook } from './kb-library.js';
import { SqlKbReviewBook } from './kb-review.js';
import { openLocalTestAttachments } from './local-test-attachments.js';
import { officialChannelsFromEnv } from './official-channels.js';
import { RatingRequestOutbox, SqlRatingRequestBook } from './rating-request.js';
import { RequestForms, SqlFormsStore } from './request-forms.js';
import { SqlResponseTargetBook } from './response-targets.js';
import { createSupportRouter } from './router.js';
import { SafetyCases, SqlSafetyBook } from './safety-cases.js';
import { PostgresSupportStore } from './store.js';
import { SupportService } from './support-service.js';
import { SqlSurveyBook } from './survey-settings.js';
import { createTicketKbLoopObserver } from './ticket-kb-loop-observation.js';
import { SqlLifecycleBook } from './ticket-lifecycle.js';
import { DarkTicketOrderSource } from './ticket-order.js';
import { SqlLinkBook, TicketLinks } from './ticket-links.js';
import { SqlCheckBook, VerificationChecks } from './verification-checks.js';
import { WithdrawalFreezes, createIdentityWithdrawalFreezeClient } from './withdrawal-freeze.js';

const SECRET = 'a-support-wire-replay-edge-secret-long-enough';
const INTERNAL = 'a-support-wire-replay-internal-secret-long-enough';
const NOWHERE = 'http://127.0.0.1:1';
const USER = '11111111-1111-4111-8111-111111111111';
const SESSION = '22222222-2222-4222-8222-222222222222';
const ID = '33333333-3333-4333-8333-333333333333';
const OPERATOR = '44444444-4444-4444-8444-444444444444';
const NOW = '2026-11-19T00:00:00.000Z';

const here = dirname(fileURLToPath(import.meta.url));
const migrations = readdirSync(join(here, '..', 'drizzle'))
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(here, '..', 'drizzle', f), 'utf8'));

let db: TestDatabase | undefined;

beforeAll(async () => {
  const url = process.env.TEST_DATABASE_URL?.trim();
  if (!url) throw new Error('TEST_DATABASE_URL is required (database name must end with _test)');
  db = await createTestDatabase({ service: 'support', url, migrations });
}, 120_000);

afterAll(async () => {
  await db?.drop();
}, 30_000);

function build(sql: TestDatabase['sql']) {
  const attachmentSettings = new SqlAttachmentSettingsBook(sql);
  const ratingRequests = new RatingRequestOutbox(new SqlRatingRequestBook(sql), async () => null);
  const store = new PostgresSupportStore(sql);
  const accounts = createAccountStateClient(NOWHERE, INTERNAL, undefined);
  const orders = new DarkTicketOrderSource();
  const testAttachments = openLocalTestAttachments({ appEnv: 'test', store: undefined, scanner: undefined, scanDelayMs: undefined });
  const staffBook = new SqlStaffBook(sql);
  const groupBook = new SqlGroupBook(sql);
  const support = new SupportService(
    store,
    accounts,
    { ...UNCONFIGURED_ATTACHMENTS, store: testAttachments.store, scanner: testAttachments.scanner },
    staffBook,
    orders,
    null,
    undefined,
    groupBook,
    [],
    new SqlPropertiesBook(sql),
    new SqlLifecycleBook(sql),
    ratingRequests,
    attachmentSettings,
    null,
    { feedbackRateLimit: null, feedbackRateWindowSeconds: null, assistantModel: null, searchQueryMax: null },
    null,
    new SqlViewBook(sql, { personal: null, shared: null }),
    null,
    null,
  );
  const guests = new GuestRequests(
    sql,
    support,
    createGuestVerificationClient({ notifyUrl: undefined, secret: undefined, s2s: undefined }),
    {
      linkTtlMinutes: null,
      rateLimit: null,
      rateWindowSeconds: null,
      retentionDays: null,
      addressKey: null,
      publicOrigin: null,
    },
  );
  const routing = new DeskRouting(new SqlRoutingBook(sql), staffBook, groupBook, support, null, null);
  const contactBook = new SqlContactBook(sql);
  const chat = new SupportChat(
    new SqlChatBook(sql),
    support,
    createChatProfileClient(NOWHERE, INTERNAL, undefined),
    {
      rateLimit: null,
      rateWindowSeconds: null,
      identityTtlSeconds: null,
      prechatFields: [],
      addressKey: null,
      retentionDays: null,
      guestRateLimit: null,
      guestRateWindowSeconds: null,
      claimSecret: createHmac('sha256', INTERNAL).update('svc-support.chat.v1').digest('hex'),
    },
    async () => (await contactBook.get()).chatHours,
    undefined,
    NO_CHAT_MAIL,
  );
  const loop = createTicketKbLoopObserver();
  const links = new TicketLinks(new SqlLinkBook(sql), support, null, null);
  support.useRecoveryLinks(() => links.recoveryTickets());
  support.useResponseTargets(new SqlResponseTargetBook(sql));
  support.useChartsSources({
    alerts: createNotifyChartsClient({ notifyUrl: undefined, secret: undefined, s2s: undefined }),
    layouts: createIdentityLayoutsClient({ identityUrl: NOWHERE, secret: INTERNAL, s2s: undefined }),
  });
  const router = createSupportRouter(
    support,
    loop,
    support,
    contactBook,
    attachmentSettings,
    new SqlSurveyBook(sql, undefined, null),
    createIdentityApprovalClient(NOWHERE, INTERNAL, undefined),
    new SqlHelpCentreBook(sql),
    new SqlKbLibraryBook(sql),
    new RequestForms(new SqlFormsStore(sql), { forms: null, fields: null }),
    new DeskMacros(new SqlMacroBook(sql), support, null),
    new KbAuthoring(store, new SqlKbReviewBook(sql)),
    guests,
    null,
    new VerificationChecks(new SqlCheckBook(sql), support, null),
    officialChannelsFromEnv(undefined),
    new SafetyCases(
      new SqlSafetyBook(sql),
      support,
      null,
      undefined,
      createBankScamTransferClient({ bankUrl: undefined, secret: INTERNAL, s2s: undefined }),
      null,
    ),
    chat,
    routing,
    new WithdrawalFreezes(support, createIdentityWithdrawalFreezeClient(NOWHERE, INTERNAL, undefined)),
    links,
  );
  return { router, loop };
}

const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-support' });

const CALLERS: Array<[string, { userId: string; scopes: Scope[] } | null]> = [
  ['anon', null],
  ['customer', { userId: USER, scopes: ['support:read', 'support:write'] }],
  ['ops', { userId: OPERATOR, scopes: ['support:read', 'support:write', 'support:ops'] }],
  ['none', { userId: USER, scopes: [] }],
];

function headers(caller: (typeof CALLERS)[number][1]): Record<string, string> {
  if (caller === null) return {};
  const raw = encodePrincipal({
    sub: caller.userId,
    userId: caller.userId,
    sid: SESSION,
    scopes: caller.scopes,
    tier: 'basic',
    mfa: false,
    expiresAt: new Date('2099-01-01T00:00:00Z'),
  } as Principal);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
    'x-intafaced-region': 'DE',
  };
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Schema = Record<string, unknown>;

function sample(schema: Schema | undefined, defs: Record<string, Schema>, depth = 0): Json {
  if (acceptsAnyJson(schema)) return null;
  if (!schema || depth > 12) return null;
  if (typeof schema.$ref === 'string') return sample(defs[schema.$ref.split('/').pop() ?? ''], defs, depth + 1);
  if ('const' in schema) return schema.const as Json;
  if (Array.isArray(schema.enum)) return schema.enum[0] as Json;
  if ('default' in schema) return schema.default as Json;
  for (const key of ['anyOf', 'oneOf'] as const) {
    const options = schema[key];
    if (Array.isArray(options)) {
      const first = (options as Schema[]).find((o) => o.type !== 'null') ?? (options as Schema[])[0];
      return sample(first, defs, depth + 1);
    }
  }
  if (Array.isArray(schema.allOf)) return sample((schema.allOf as Schema[])[0], defs, depth + 1);
  const type = Array.isArray(schema.type) ? (schema.type as string[]).find((t) => t !== 'null') : schema.type;
  switch (type) {
    case 'object': {
      const properties = (schema.properties ?? {}) as Record<string, Schema>;
      const required = (schema.required ?? []) as string[];
      return Object.fromEntries(required.map((k) => [k, sample(properties[k], defs, depth + 1)]));
    }
    case 'array': {
      const min = typeof schema.minItems === 'number' ? schema.minItems : 0;
      const items = Array.isArray(schema.prefixItems) ? (schema.prefixItems as Schema[]) : null;
      if (items) return items.map((item) => sample(item, defs, depth + 1));
      return Array.from({ length: min }, () => sample(schema.items as Schema, defs, depth + 1));
    }
    case 'string': {
      if (schema.format === 'uuid') return ID;
      if (schema.format === 'date-time') return NOW;
      if (schema.format === 'date') return '2026-11-19';
      if (schema.format === 'email') return 'replay@example.test';
      if (schema.format === 'uri') return 'https://example.test/';
      const min = typeof schema.minLength === 'number' ? schema.minLength : 1;
      return 'x'.repeat(Math.max(1, min));
    }
    case 'integer':
    case 'number':
      return typeof schema.minimum === 'number'
        ? schema.minimum
        : typeof schema.exclusiveMinimum === 'number'
          ? schema.exclusiveMinimum + 1
          : 1;
    case 'boolean':
      return true;
    case 'null':
      return null;
    default:
      return null;
  }
}

function validInput(inputs: readonly unknown[]): Json | undefined {
  if (inputs.length === 0) return undefined;
  const merged = inputs.map((parser) => {
    try {
      const json = z.toJSONSchema(parser as z.ZodType, { io: 'input', unrepresentable: 'any' }) as Schema;
      return sample(json, (json.$defs ?? {}) as Record<string, Schema>);
    } catch {
      return null;
    }
  });
  if (merged.every((m) => m !== null && typeof m === 'object' && !Array.isArray(m))) return Object.assign({}, ...merged);
  return merged[0] ?? null;
}

const EXPECTED_CALLER_GROUPS: ReadonlyArray<[Record<string, unknown>, readonly string[]]> = [
  [
    { caller: 'scope', type: 'query' },
    [
      'accountFreezeRecords',
      'accountState',
      'attachment',
      'attachmentDownload',
      'attachmentDownloadOps',
      'attachmentLimits',
      'attachmentOps',
      'attachmentStatus',
      'awaitingMine',
      'bulkPolicy',
      'caseFile',
      'categories',
      'chatDeskPoll',
      'chatEnquiries',
      'chatInbox',
      'createdByRequest',
      'customerBalance',
      'deskScope',
      'events',
      'get',
      'groupsList',
      'groupsLog',
      'helpCentreChanges',
      'helpCentreTranslations',
      'kbAudienceChanges',
      'kbDraft',
      'kbFeedbackSummary',
      'kbHistory',
      'kbSearchMisses',
      'kbTemplates',
      'listAll',
      'listComments',
      'listMine',
      'listQueue',
      'macroApply',
      'macros',
      'myLinkedRecords',
      'myTicketProperties',
      'next',
      'previewMerge',
      'propertyChanges',
      'queueMetrics',
      'ratedMine',
      'rating',
      'ratingOps',
      'ratingSummary',
      'readAccess',
      'readDisclosure',
      'requestForms',
      'requestFormsAll',
      'requestSource',
      'requestTeam',
      'responseTargets',
      'routingLog',
      'routingOverview',
      'routingWaiting',
      'safety.mine',
      'signature',
      'staffAvailabilityLog',
      'staffAvailabilityPolicy',
      'staffList',
      'surveys',
      'ticketAttachments',
      'ticketChartsLookup',
      'ticketFieldValues',
      'ticketLifecycle',
      'ticketLinks',
      'ticketOrder',
      'ticketProperties',
      'ticketRouting',
      'verificationChecks',
      'viewsCounts',
      'viewsList',
      'withdrawalFreezeRecords',
    ],
  ],
  [
    { caller: 'scope', type: 'mutation' },
    [
      'addInternalNote',
      'assign',
      'attach',
      'attachOps',
      'bulkUpdate',
      'chatAccept',
      'chatDeskClose',
      'chatIdentityToken',
      'chatReply',
      'claim',
      'claimNext',
      'close',
      'comment',
      'configureSurvey',
      'create',
      'defineRequestField',
      'defineRequestForm',
      'escalate',
      'grantRead',
      'groupsAddMember',
      'groupsRemoveMember',
      'groupsSave',
      'kbApprove',
      'kbFeedback',
      'kbPublishDraft',
      'kbPublishText',
      'kbSaveCategory',
      'kbSaveDraft',
      'kbSaveSection',
      'kbSaveTemplate',
      'kbSendBack',
      'kbSubmitForReview',
      'linkRecord',
      'macroSave',
      'mergeTickets',
      'publishKb',
      'rate',
      'recordVerificationCheck',
      'requestAccountFreeze',
      'requestWithdrawalFreeze',
      'responseTargetsSave',
      'routingRun',
      'routingSetMode',
      'safety.complain',
      'safety.reportBereavement',
      'safety.reportScam',
      'setAttachmentSettings',
      'setContactChannels',
      'setHelpCentre',
      'setHelpCentreTranslation',
      'setKbAudience',
      'setKbSegment',
      'setProperties',
      'setStatus',
      'settle',
      'signatureSet',
      'staffAppoint',
      'staffHeartbeat',
      'staffSetAvailability',
      'staffSetRouting',
      'ticketSetGroup',
      'ticketSetRequiredSkill',
      'unclaim',
      'unpublishKb',
      'viewsDelete',
      'viewsSave',
    ],
  ],
  [
    { caller: 'public', type: 'query' },
    [
      'chatAvailability',
      'contactChannels',
      'getKb',
      'helpCentre',
      'helpCentreLanguage',
      'kbAnswer',
      'kbLibrary',
      'kbNeedsSignIn',
      'kbPopular',
      'kbRelated',
      'kbSection',
      'kbTopic',
      'listKb',
      'officialChannels',
      'safety.mulePolicy',
      'searchKb',
    ],
  ],
  [
    { caller: 'public', type: 'mutation' },
    [
      'chatClose',
      'chatContinueByEmail',
      'chatOpen',
      'chatPoll',
      'chatSend',
      'guestCreate',
      'guestReply',
      'guestThread',
      'guestVerify',
      'kbFeedbackPublic',
      'kbSearchClick',
    ],
  ],
];

const PROFILES: Record<string, Record<string, string>> = {
  P0: {
    '400:BAD_REQUEST': 'wt:ops',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(support:ops)': 'customer|none|wt:customer',
    '404:NOT_FOUND': 'ops',
  },
  P1: {
    '400:BAD_REQUEST': 'wt:ops',
    '401:UNAUTHORIZED': 'anon',
    '403:FORBIDDEN': 'ops',
    '403:scope.denied(support:ops)': 'customer|none|wt:customer',
  },
  P2: { '200:OK': 'ops|wt:ops', '401:UNAUTHORIZED': 'anon', '403:scope.denied(support:ops)': 'customer|none|wt:customer' },
  P3: {
    '400:BAD_REQUEST': 'wt:ops',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(support:ops)': 'customer|none|wt:customer',
    '412:PRECONDITION_FAILED': 'ops',
  },
  P4: { '400:BAD_REQUEST': 'ops|wt:ops', '401:UNAUTHORIZED': 'anon', '403:scope.denied(support:ops)': 'customer|none|wt:customer' },
  P5: {
    '200:OK': 'ops',
    '400:BAD_REQUEST': 'wt:ops',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(support:ops)': 'customer|none|wt:customer',
  },
  P6: {
    '400:BAD_REQUEST': 'wt:customer|wt:ops',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(support:read)': 'none',
    '404:NOT_FOUND': 'customer|ops',
  },
  P7: { '200:OK': 'customer|ops|wt:customer|wt:ops', '401:UNAUTHORIZED': 'anon', '403:scope.denied(support:read)': 'none' },
  P8: { '200:OK': 'anon|customer|none|ops|wt:customer|wt:ops' },
  P9: { '200:OK': 'anon|customer|none|ops', '400:BAD_REQUEST': 'wt:customer|wt:ops' },
  P10: { '400:BAD_REQUEST': 'wt:customer|wt:ops', '412:PRECONDITION_FAILED': 'anon|customer|none|ops' },
  P11: { '400:BAD_REQUEST': 'anon|customer|none|ops|wt:customer|wt:ops' },
  P12: {
    '400:BAD_REQUEST': 'wt:ops',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(support:ops)': 'customer|none|wt:customer',
    '404:support.kb_draft_unknown': 'ops',
  },
  P13: { '400:BAD_REQUEST': 'wt:customer|wt:ops', '403:scope.denied(support:write)': 'none', '404:NOT_FOUND': 'anon|customer|ops' },
  P14: {
    '400:BAD_REQUEST': 'wt:customer|wt:ops',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(support:write)': 'none',
    '404:NOT_FOUND': 'customer|ops',
  },
  P15: {
    '400:BAD_REQUEST': 'wt:customer|wt:ops',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(support:read)': 'none',
    '412:PRECONDITION_FAILED': 'customer|ops',
  },
  P16: { '200:OK': 'after:ops|anon|customer|none|ops' },
  P17: {
    '400:BAD_REQUEST': 'wt:customer|wt:ops',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(support:write)': 'none',
    '412:PRECONDITION_FAILED': 'customer|ops',
  },
  P18: {
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(support:ops)': 'customer|none|wt:customer',
    '412:PRECONDITION_FAILED': 'ops|wt:ops',
  },
  P19: { '401:UNAUTHORIZED': 'anon', '403:FORBIDDEN': 'ops|wt:ops', '403:scope.denied(support:ops)': 'customer|none|wt:customer' },
  P20: { '400:BAD_REQUEST': 'customer|ops|wt:customer|wt:ops', '401:UNAUTHORIZED': 'anon', '403:scope.denied(support:write)': 'none' },
  P21: {
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(support:write)': 'none',
    '412:PRECONDITION_FAILED': 'customer|ops|wt:customer|wt:ops',
  },
  P22: {
    '400:BAD_REQUEST': 'wt:customer|wt:ops',
    '400:support.category_unknown': 'customer|ops',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(support:write)': 'none',
  },
  P23: {
    '200:OK': 'customer|ops',
    '400:BAD_REQUEST': 'wt:customer|wt:ops',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(support:read)': 'none',
  },
  P24: {
    '400:BAD_REQUEST': 'wt:ops',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(support:ops)': 'customer|none|wt:customer',
    '403:support.not_lead': 'ops',
  },
  P25: {
    '200:OK': 'customer|ops',
    '400:BAD_REQUEST': 'wt:customer|wt:ops',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(support:write)': 'none',
  },
  P26: {
    '400:BAD_REQUEST': 'wt:customer|wt:ops',
    '401:UNAUTHORIZED': 'anon',
    '403:scope.denied(support:read)': 'none',
    '404:support.not_found': 'customer|ops',
  },
};

const DOORS: Record<string, readonly string[]> = {
  P0: [
    'accountFreezeRecords',
    'accountState',
    'addInternalNote',
    'attachOps',
    'attachmentDownloadOps',
    'attachmentOps',
    'caseFile',
    'chatDeskPoll',
    'chatReply',
    'claim',
    'customerBalance',
    'escalate',
    'linkRecord',
    'macroApply',
    'propertyChanges',
    'ratingOps',
    'readDisclosure',
    'recordVerificationCheck',
    'requestAccountFreeze',
    'requestWithdrawalFreeze',
    'setStatus',
    'ticketChartsLookup',
    'ticketLifecycle',
    'ticketLinks',
    'ticketOrder',
    'ticketProperties',
    'unclaim',
    'verificationChecks',
    'viewsDelete',
    'withdrawalFreezeRecords',
  ],
  P1: [
    'assign',
    'chatAccept',
    'chatDeskClose',
    'configureSurvey',
    'defineRequestField',
    'defineRequestForm',
    'groupsAddMember',
    'groupsLog',
    'groupsRemoveMember',
    'groupsSave',
    'responseTargetsSave',
    'routingLog',
    'routingRun',
    'routingSetMode',
    'staffAvailabilityLog',
    'staffSetRouting',
    'ticketRouting',
    'ticketSetGroup',
    'ticketSetRequiredSkill',
  ],
  P2: [
    'attachmentStatus',
    'bulkPolicy',
    'deskScope',
    'groupsList',
    'kbTemplates',
    'macros',
    'next',
    'queueMetrics',
    'requestFormsAll',
    'responseTargets',
    'signature',
    'staffAvailabilityPolicy',
    'staffList',
    'surveys',
    'viewsCounts',
    'viewsList',
  ],
  P3: [
    'bulkUpdate',
    'helpCentreChanges',
    'helpCentreTranslations',
    'kbFeedbackSummary',
    'kbSearchMisses',
    'listAll',
    'listQueue',
    'mergeTickets',
    'ratingSummary',
    'setKbSegment',
    'settle',
    'staffAppoint',
    'viewsSave',
  ],
  P4: [
    'kbPublishText',
    'kbSaveDraft',
    'publishKb',
    'setAttachmentSettings',
    'setContactChannels',
    'setHelpCentre',
    'setHelpCentreTranslation',
    'setKbAudience',
    'setProperties',
    'staffSetAvailability',
    'unpublishKb',
  ],
  P5: [
    'chatEnquiries',
    'chatInbox',
    'kbAudienceChanges',
    'kbHistory',
    'kbSaveCategory',
    'kbSaveSection',
    'kbSaveTemplate',
    'previewMerge',
    'requestSource',
    'signatureSet',
  ],
  P6: ['attachment', 'attachmentDownload', 'get', 'myLinkedRecords', 'myTicketProperties', 'rating', 'readAccess', 'requestTeam'],
  P7: ['attachmentLimits', 'awaitingMine', 'categories', 'ratedMine', 'requestForms', 'safety.mine'],
  P8: ['chatAvailability', 'contactChannels', 'helpCentre', 'kbLibrary', 'officialChannels', 'safety.mulePolicy'],
  P9: ['getKb', 'kbNeedsSignIn', 'kbPopular', 'kbRelated', 'kbSearchClick', 'kbTopic'],
  P10: ['guestCreate', 'helpCentreLanguage', 'kbAnswer', 'kbSection', 'listKb', 'searchKb'],
  P11: ['chatOpen', 'guestReply', 'guestThread', 'guestVerify', 'kbFeedbackPublic'],
  P12: ['kbApprove', 'kbDraft', 'kbPublishDraft', 'kbSendBack', 'kbSubmitForReview'],
  P13: ['chatClose', 'chatContinueByEmail', 'chatPoll', 'chatSend'],
  P14: ['close', 'comment', 'grantRead', 'rate'],
  P15: ['events', 'listComments', 'listMine', 'ticketAttachments'],
  P16: ['/health', '/ready'],
  P17: ['attach', 'kbFeedback'],
  P18: ['claimNext', 'staffHeartbeat'],
  P19: ['routingOverview', 'routingWaiting'],
  P20: ['safety.reportBereavement', 'safety.reportScam'],
  P21: ['chatIdentityToken'],
  P22: ['create'],
  P23: ['createdByRequest'],
  P24: ['macroSave'],
  P25: ['safety.complain'],
  P26: ['ticketFieldValues'],
};

function sigOf(status: number, body: string): string {
  if (!body) return `${status}:empty`;
  let b: Record<string, unknown>;
  try {
    b = JSON.parse(body) as Record<string, unknown>;
  } catch {
    return `${status}:raw`;
  }
  if (b && typeof b === 'object' && !Array.isArray(b)) {
    if (b.error && typeof b.error === 'object') {
      const err = b.error as {
        code?: unknown;
        message?: string;
        data?: { code?: unknown; intafacedCode?: unknown; cause?: { code?: unknown } };
      };
      const code = err.data?.cause?.code ?? err.data?.intafacedCode ?? err.data?.code ?? err.code;
      const scope = /Scope "([^"]+)" is required/.exec(String(err.message ?? ''));
      return scope ? `${status}:${String(code)}(${scope[1]})` : `${status}:${String(code)}`;
    }
    if ('code' in b) return `${status}:${String(b.code)}`;
    if (typeof b.error === 'string') return `${status}:${b.error}`;
    if (b.reached && typeof b.reached === 'object') {
      const r = b.reached as { method?: string };
      const hdrs = Array.isArray(b.headers) ? (b.headers as string[]) : [];
      return `${status}:proxied(${String(r.method)}${hdrs.includes('x-intafaced-principal') ? '+p' : ''})`;
    }
    if ('result' in b || 'ok' in b || 'ready' in b || 'status' in b) return `${status}:OK`;
  }
  return `${status}:json`;
}

function expandProfiles(): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const [pid, calls] of Object.entries(DOORS)) {
    const row: Record<string, string> = {};
    for (const [sig, keys] of Object.entries(PROFILES[pid]!)) for (const k of keys.split('|')) row[k] = sig;
    for (const call of calls) out[call] = row;
  }
  return out;
}

function expandCallers() {
  return EXPECTED_CALLER_GROUPS.flatMap(([meta, paths]) => paths.map((path) => ({ path, ...meta }))).sort((a, b) =>
    a.path.localeCompare(b.path),
  );
}

async function replay(sql: TestDatabase['sql']) {
  const { router, loop } = build(sql);
  const r: AnyRouter = router;
  const procedures: Record<string, AnyProcedure> = r._def.procedures;
  const calls = Object.entries(procedures)
    .filter(([, p]) => p._def.type !== 'subscription')
    .sort(([a], [b]) => a.localeCompare(b));
  const app = await createSupportHttpApp({ router, edgeContext, serviceName: 'svc-support', identitySecret: INTERNAL, loop });
  const answers: Record<string, Record<string, string>> = {};
  const send = async (method: 'GET' | 'POST', url: string, h: Record<string, string>, payload?: string) => {
    const res = await app.inject({
      method,
      url,
      headers: method === 'POST' ? { ...h, 'content-type': 'application/json' } : h,
      ...(method === 'POST' ? { payload: payload ?? '' } : {}),
    });
    return sigOf(res.statusCode, res.body);
  };
  try {
    for (const door of ['/health', '/ready']) {
      const row: Record<string, string> = {};
      for (const [callerName, caller] of CALLERS) row[callerName] = await send('GET', door, headers(caller));
      answers[door] = row;
    }
    for (const [path, proc] of calls) {
      const valid = validInput(proc._def.inputs);
      const query = proc._def.type === 'query';
      const ask = (input: unknown, caller: Caller | null) => {
        const url = `/trpc/${path}${query && input !== undefined ? `?input=${encodeURIComponent(JSON.stringify(input))}` : ''}`;
        return query
          ? send('GET', url, headers(caller))
          : send('POST', url, headers(caller), input === undefined ? '' : JSON.stringify(input));
      };
      const row: Record<string, string> = {};
      for (const [callerName, caller] of CALLERS) row[callerName] = await ask(valid, caller);
      for (const name of ['customer', 'ops'] as const) row[`wt:${name}`] = await ask(7, CALLERS.find(([n]) => n === name)![1]);
      answers[path] = row;
    }
    for (const door of ['/health', '/ready'])
      answers[door]!['after:ops'] = await send('GET', door, headers(CALLERS.find(([name]) => name === 'ops')?.[1] ?? null));
  } finally {
    await app.close();
  }
  return { callers: procedureCallers(r), answers };
}

describe('the wire replay: svc-support enforces every door caller and policy', () => {
  it('every door enforces its caller table, scopes, ops boundaries, fail-closed posture, and validation', async () => {
    if (!db) throw new Error('no test database');
    const now = await replay(db.sql);
    expect(now.callers).toEqual(expandCallers());
    const expected = expandProfiles();
    expect(Object.keys(now.answers).sort()).toEqual(Object.keys(expected).sort());
    const diffs = Object.entries(expected).flatMap(([call, row]) =>
      Object.entries(row)
        .filter(([k, want]) => now.answers[call]?.[k] !== want)
        .map(([k, want]) => `${call} ${k}: want ${want}, got ${now.answers[call]?.[k] ?? 'MISSING'}`),
    );
    expect(diffs).toEqual([]);
  }, 300_000);
});

function acceptsAnyJson(schema: unknown): boolean {
  if (typeof schema !== 'object' || schema === null) return false;
  const options = (schema as { anyOf?: unknown }).anyOf;
  if (!Array.isArray(options)) return false;
  const kinds = new Set(options.map((o: unknown) => (typeof o === 'object' && o !== null ? (o as { type?: unknown }).type : undefined)));
  return ['string', 'number', 'boolean', 'null', 'array', 'object'].every((k) => kinds.has(k));
}
