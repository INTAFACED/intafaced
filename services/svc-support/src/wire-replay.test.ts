import { createHmac } from 'node:crypto';
import { createHash } from 'node:crypto';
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
import { SafetyCases, SqlSafetyBook, referenceOf } from './safety-cases.js';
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
const FIXED_IDS = new Set([USER, SESSION, ID, OPERATOR]);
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

const INPUTS = (valid: Json | undefined): Array<[string, unknown]> => [
  ['valid', valid],
  ['absent', undefined],
  ['wrong-type', 7],
  ['empty', {}],
  ['extra-key', valid !== null && typeof valid === 'object' && !Array.isArray(valid) ? { ...valid, extra: 1 } : { extra: 1 }],
];

function normalizer() {
  const seen = new Map<string, string>();
  return (body: string) =>
    body
      .replace(/"stack":"(?:[^"\\]|\\.)*"/g, '"stack":"<stack>"')
      .replace(/"requestId":"req-[0-9a-z]+"/g, '"requestId":"<request>"')
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, (id) => {
        if (FIXED_IDS.has(id)) return id;
        if (!seen.has(id)) seen.set(id, `<uuid-${seen.size + 1}>`);
        return seen.get(id) as string;
      })
      .replace(/\b(CP|BR|SC)-[0-9A-F]{8}\b/g, (ref, kind: 'CP' | 'BR' | 'SC') => {
        const id = [...seen.keys()].find(
          (u) => referenceOf(({ CP: 'complaint', BR: 'bereavement', SC: 'scam' } as const)[kind], u) === ref,
        );
        return id ? `${kind}-<ref of ${(seen.get(id) as string).slice(1, -1)}>` : ref;
      })
      .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})/g, '<time>')
      .replace(/"(last\w*AtMs|ageMs)":\d+/g, '"$1":"<ms>"');
}

interface Golden {
  readonly callers: ReadonlyArray<{ path: string }>;
  readonly inputs: Record<string, unknown>;
  readonly answers: Record<string, { status: number; body: string }>;
}

async function replay(sql: TestDatabase['sql']): Promise<Golden> {
  const { router, loop } = build(sql);
  const r: AnyRouter = router;
  const procedures: Record<string, AnyProcedure> = r._def.procedures;
  const calls = Object.entries(procedures)
    .filter(([, p]) => p._def.type !== 'subscription')
    .sort(([a], [b]) => a.localeCompare(b));
  const app = await createSupportHttpApp({ router, edgeContext, serviceName: 'svc-support', identitySecret: INTERNAL, loop });
  const norm = normalizer();
  const inputs: Golden['inputs'] = {};
  const answers: Golden['answers'] = {};
  const send = async (method: 'GET' | 'POST', url: string, h: Record<string, string>, payload?: string) => {
    const res = await app.inject({
      method,
      url,
      headers: method === 'POST' ? { ...h, 'content-type': 'application/json' } : h,
      ...(method === 'POST' ? { payload: payload ?? '' } : {}),
    });
    return { status: res.statusCode, body: norm(res.body) };
  };
  try {
    for (const door of ['/health', '/ready'])
      for (const [callerName, caller] of CALLERS) answers[`${door} - ${callerName}`] = await send('GET', door, headers(caller));
    for (const [path, proc] of calls) {
      const valid = validInput(proc._def.inputs);
      inputs[path] = valid ?? null;
      const query = proc._def.type === 'query';
      for (const [inputName, input] of INPUTS(valid))
        for (const [callerName, caller] of CALLERS) {
          const url = `/trpc/${path}${query && input !== undefined ? `?input=${encodeURIComponent(JSON.stringify(input))}` : ''}`;
          answers[`${path} ${inputName} ${callerName}`] = query
            ? await send('GET', url, headers(caller))
            : await send('POST', url, headers(caller), input === undefined ? '' : JSON.stringify(input));
        }
    }
    for (const door of ['/health', '/ready'])
      answers[`${door} after ops`] = await send('GET', door, headers(CALLERS.find(([name]) => name === 'ops')?.[1] ?? null));
  } finally {
    await app.close();
  }
  return { callers: procedureCallers(r), inputs, answers };
}

/** The recording holds each distinct answer once, as `<status> <body>`, with every request that must get it. */

/** Reads both shapes of a recording: `<status> <body>` with every request that must get it, or one request with its answer. */

function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : canonicalJson(x))).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
    .join(',')}}`;
}

function digestOf(v: unknown): string {
  return createHash('sha256').update(canonicalJson(v)).digest('hex');
}

const EXPECTED_CALLERS_SHA256 = '316a2b9b2c68710f33a3d63a461a4e124d5efc1d2223b6247a54b9df903369fe';
const EXPECTED_INPUTS_SHA256 = '82d6500bb3ecf7809afbd81f66c3d2c119955da62fc22852352ba484bb6776fd';
const EXPECTED_DOOR_SHA256: Record<string, string> = {
  '/health': '406389f872a97f23af005c5e599887f83b8079cf2199d923961d865120c99704',
  '/ready': '90da4c97bda6d401af6c13d36a929a6e39c56690d9686765d1c0ffc17f36a681',
  accountFreezeRecords: 'daff16464f67b5187bf40c7a6f9a5279519ea9c556e972f1cd95c76cbbf06b5d',
  accountState: 'c64728a05701a71b4b6e3084ffb9ab42dfd6b9b1c91abb2ddf1cc0d4dcbab374',
  addInternalNote: 'bff53e3269c131f91f3a0d5fbabc03b1a0bd174c208e4f01f412ac59c8e7a6ae',
  assign: '6306423f8dad8f93fba274202d884a91eb15bbf7b678a50e5b2a265c43fa529f',
  attach: 'dbc4259b278d5e3d45e6ae60b40df03193ff29031a50dd40d84feba424f74452',
  attachOps: 'eea6e7e1b5c247c33f7591cf86f018470b43382c2758bbe1d3c8c8fde3f130cf',
  attachment: '70d5ed3c4d193a12554d77ff4a829bee28cdc476b7fb228364d9e1d79228a23e',
  attachmentDownload: '1156418c42f8d1d9b5c58c7072be2ad2f734f85229d6686d16cc6b11c258ee3e',
  attachmentDownloadOps: 'af40b8b02390e96eb33adfb2d2678543f03ee95251a6cb8cf46a508d2696efe1',
  attachmentLimits: '1efe43a87dcc1ac8a78e6d177f079f619651a550ef785176f25af9ac27f76a36',
  attachmentOps: '9fba65691ca42dd18acfba7aa12095163c433e0bd2a9fa137fee34ec61a9c63c',
  attachmentStatus: '0dd9b60a324eb493fafc0006d6fe0ebc1f7b3d0c4e5e81b43ab7b4cbb8d6b696',
  awaitingMine: 'cf927a97b508a78c46fd255058210d251309171681b5e0465f5bfd340e175a04',
  bulkPolicy: 'de63d4a024c40f1b690d1b0f470fe3aa517311b5beac922c5a7a17a2f699b68e',
  bulkUpdate: 'bb91997d83fc301e1e4cc43296e0dc0bd34592cc58d1b7ea9ce2ba808894322e',
  caseFile: '3093ad01249a89c0a5d2ff1f35b9ed83233a2bace0a6c44b40605a789397becb',
  categories: '84055fc585316c19f01b33f00cab25c7017bb427dc1aa83c6e26b6a4990c8804',
  chatAccept: 'f6236f5eb6053b474d1fce3beefd8aaa849c65fc2f25d4f1ae0c6f85b2e78e01',
  chatAvailability: 'a0a6cfe807f79db84cba8800c8859b52a66b4b04619e2c14a4f91d9e2e174ec6',
  chatClose: '37545372d31465a580caf05b15d418cb4687692a7114fa243c8c94e28fb075a1',
  chatContinueByEmail: 'e04c3737c56068dba88839a4b49c593669d1b89a487ec6ed8740de1647b235ce',
  chatDeskClose: 'cf7fff4d755b6233d4d4b92a9ec7d4f9fb67021df4c2302260bad370bc602100',
  chatDeskPoll: '0c1db0c4afc3e88fdbb8c15614f83e150a0335bd120f121027ca70eaa9d11376',
  chatEnquiries: '2e07a942e5bcc021a0d00c7150ac014e5b978d183f17b06b612a741863e62267',
  chatIdentityToken: 'd68ae4ce18dfdc75e900253b38df012feb1cd99033199e9e0c518a97954dd580',
  chatInbox: 'e78d5ec016f21b6f7f4db68ef886608eb6c3d658678af576de579742f5af5c33',
  chatOpen: 'b8b49a42c4b3026dc5a9de8e52fd50c14d047c8630ca971c497175c48985d56d',
  chatPoll: '76c740becf557336ffa905a1569d8489098cd1acd82a8d5c992cf3d0e8dbf905',
  chatReply: '708dc9df12b9977e3f02cf71e6f2b940ce17bb28385bbd53e4b008efb191435b',
  chatSend: '8efd2a6d0b01aec9554db384c4f5518fd566f522bd35908b36925b6ca90b3a04',
  claim: 'e55ab84c9821918d4fc26696a314114f48d2fe784d63290ab27128c993e0b2ed',
  claimNext: '33644a78dab516af5f78bf6687c2f106f0364952f99c214921b6b0ac2970e4cd',
  close: '5a6a3e8fccbed4c7839d8f7d3fb1ac440368fe1833f152c8e729629929d50348',
  comment: '8c73f9b024f4458e16d187ccb209e8093464ab7f06fb1e1670b03290470c5474',
  configureSurvey: 'e81508e5dec8b23da30d6ecfba03a1938a0c2e838ccff75cf2c42b5d648508b9',
  contactChannels: 'ec0b81538048c24e514a1b5ceb5d1aa40709f85ee86d0b031c44e076055b4162',
  create: '76e82bc21d883c43186ac41ced5829237a631c0be155f1eb09cd6e423404dd21',
  createdByRequest: '04bea5b51ebb36360352086187cf55e08d598c5fab7605384c2d49f272177b8a',
  customerBalance: '66ce4fe465c90028046cedab48672dc44aeda55a8d34a68a9ef87d99e5c81b19',
  defineRequestField: '7c3894c896431ffa1737387abe87a8c1bd1bb7efe0924fafd2b5d195cae577ae',
  defineRequestForm: '225c4bd4387908b69087a69325a2a4fea1440b673093872c23c1cad67b2ebdf6',
  deskScope: '3da8cf66c6519e69d51871ab2819e97ab86bd342a1ef647b02a04ec5c3cb7e23',
  escalate: 'fc6ed4dd06c2b4213920f9cff4a42d3b1bfe1bb11783547b93caeb86fade7321',
  events: '2deef5d1a3b114d617df364ddef07ef0e55b7e2d3b5f0b11c15d7a4cb7ec205b',
  get: '5ed3b365d11296a22b1ba429eeb6bf5cb216d945bd3ac0087b65587174eed233',
  getKb: '363e5349860f00ce83afdd363cb952d3a592da416f5599273f51262d8d8a9309',
  grantRead: 'b2d2cdc26a31260ff8aa3b66bb0fcb046cc7927f9937ba0b68a87aa4378604c5',
  groupsAddMember: 'cb48e43cad0ba24fbe6a3d2933468a1ab2437ae14bf340fd61a42d6599268806',
  groupsList: '9d4965f9e618a8a4d6e9f75a53c194f104e4c83f5a8c84fb934c6480d8b2526f',
  groupsLog: '8622cad4eb0c15c0e0924fa39c138d4c716e7b520b7414d81c16f623c0804fec',
  groupsRemoveMember: 'f774bbed70e0cc2193c9c00a5fb08ed082c67e7ad44db977b57e97ef9d25fd6f',
  groupsSave: '3e6b09e0943098e2d4c8103c661467c525ed522665a48011401a36fea8501648',
  guestCreate: '29f1bc54854350d01450678f99caa682e383c3335170409c23ddcb370bb82bb8',
  guestReply: 'e96955df88ba467a31985f6c1c3616908991e4f0463ac1614915c7497eb6bd1f',
  guestThread: 'f867a9e12c5b64c6a7024b77e774675d67944b53ced2d8027afcfab97a7a9f38',
  guestVerify: 'a4211c519656aaf69532e75d2ea875b53bf1873e1d0c37009e3eea96179dbcd4',
  helpCentre: '10edeb1e3817a59b1c50d695f5544e67dcdefb89aa55d763a256d43716ba1942',
  helpCentreChanges: '5ad54fcf6827aa0fe76568777f7f853adc28a9d0e9324973b9c3245133e822eb',
  helpCentreLanguage: '1278ea9420f082d8a8667a40ee10f924e5c97c495bfeb41f67bcc83e7fa913a5',
  helpCentreTranslations: 'a87774de1936954be560ebd248c70b0fe50e38e8cb8b5610d20822ce1fb6d096',
  kbAnswer: '999b17945fb2abca60a03abbcde6a3fe0c6ad5218eec288d81b40a7e518c869b',
  kbApprove: '7133d05b005852adbe378fadd7b03ee2462eaeb0d3e4b234aa2c7bf0ec7e2e41',
  kbAudienceChanges: '8b624309e1e1d51b24b9d41eb7bb348057ae9dd1d41b7ef5ccaf3fb64c160731',
  kbDraft: 'a9741d98e74e13ac0360d6e74307082acf2795ef4fed87d30a4b4c687174d1ec',
  kbFeedback: '7ddc9031a1dbfab184345552a2f948290e1c91e81637445ef825f1db390266f8',
  kbFeedbackPublic: '4e9dba890f827b98a5ad679ddc432fe45f36fae1949b65bbdd5763b77b0898f7',
  kbFeedbackSummary: '1f4aa7d0465b07039c6cba85c2bf702ca0f313a24569fba9da293f7b6c6f8a69',
  kbHistory: 'edaf3740b878dba042a42721629b502e4eb475e780968cb989227c41e6cd3009',
  kbLibrary: 'f6fa6d9e1de0b5db1f78e6682e78e303a5e0461966e73b87400be53b78206f1c',
  kbNeedsSignIn: '858b8ce8de1cb8eaa8eec334a327b215ab5a927346a971ff6eb5ebf7f5110392',
  kbPopular: 'cb343200652dcc1d5f28c74e352b7eb729dbe6602f23ba63e509ce36c37ad49f',
  kbPublishDraft: 'db1649e2f2d83fe81dd1d4a36f4ac489c84ff8be71b29ca7637423ef33365445',
  kbPublishText: '89be3a1dfde5d832e4ced72f6ad9f23651df6c8646c642910b76b0e1628458c8',
  kbRelated: 'db0b0cd83e4e846094a3560a69b40f7c42e40ba95301c997a01c2e129e473041',
  kbSaveCategory: 'c6679d87e450b97d0d20bf36d56e25c902ace199f3aa684650248cf068b1b85c',
  kbSaveDraft: '3c382d0a2ab81c90ed8932aa687aaa59f3a45ab231a585825f521d0894cd62c3',
  kbSaveSection: '28d2d0a7c786ced69ce154c9f995488a92ba4ab3cfcf07a811ce9801c1eff8d6',
  kbSaveTemplate: '79bfcf71ac62579c2bb31374c3c75607c8e63211d11929f06b270a53c85b0ac1',
  kbSearchClick: '989eae0e2ab6643155927dbd5fa5b181f7bdad3641b578f3c638b4f6ec5e9069',
  kbSearchMisses: '24bff2928e476bd7c0f90d960d58c2f5297e7364499b1db13bcfe0a26f68e262',
  kbSection: 'faea17e07160d4f66464ce69274901528a298df59676b106629c4231a5f0ed53',
  kbSendBack: '31acedea903ae424bac6ca02a254fd6899ec88eeb5fccde246ef235ff6c19cf6',
  kbSubmitForReview: 'ed4767e94ff49f1f6d754afa0fbadf32f41c0bc9aa7d93be0fa2a7ade762fcee',
  kbTemplates: '7581dcd08fcb29962a77d3e37088a2095e1786dd4d8fa6cc3b1bba02a548afdb',
  kbTopic: 'fedbb8e6fea9b86fd594fd7ac7935acc9769c1398801a0415f2703b05a3ac207',
  linkRecord: 'b37bc887dbb496cb6267e8661359afc08f22e8db072da8a6e2e42dfe1d08d8bb',
  listAll: 'ef240bd88d9816a4cf377bc8fcedbe913ff28ba9ec21a1c6d77ea4aa23f193d5',
  listComments: '4af26338f0961e1395736cb1c3d8415812d616c1780d13156938648908853a3e',
  listKb: '92cfc19fb0c4257c52d2d4c62eb72cefb5c72e6114d22a4fd2dcb29de439789d',
  listMine: '0e54526244232744d8caf63d9bc0bf899a9e13383948a8784848c00bb795b9f4',
  listQueue: 'addc7580a73ab84da81fe64f2719546e804b6887173e58ec28023acc8f3fde97',
  macroApply: '2842307e963bccaae9ef0fdb713e86a90c8911e7f12b79999f81817502e0c1ee',
  macroSave: '3e664df34ff395339d8fd2ef12b55ab4cb8ef973f97d9ab991b2efa4d8411278',
  macros: 'f461d3c30a6f8dd31534caa98a749827e55c9a7d4df676188811d4ee5ca910b8',
  mergeTickets: '0f63cbb8972d12b7aa6cf8d83faffcfa4f4a11a7de3bd9b5fc9d8314a40a3e87',
  myLinkedRecords: 'f7f3b276523f31cf07c603d073b51524bd22b8af40f3d8e1c5f9709ca0f8529e',
  myTicketProperties: 'd8919b15998e61a76e03ed325f8a62c987733f5059359c9e1f3e89ee95be1a4e',
  next: 'c7a6f3658940033b97f2695f70f69c79c7952988a08c057db8377639e008d91f',
  officialChannels: '07d7a0e74fd5d61b45130f980cffac3758debd8bf0db32d376e7af6f9bc77902',
  previewMerge: '7a40066564b4ba34665ef954d4350b3d67c4a34f3607adbc0427aad8d1c82a65',
  propertyChanges: '3ec7146f9766e57947a9d859c060902edabecb4de04cbdd309db643fa5f885c2',
  publishKb: '8971181e5907a657b8d5d789e6115751e8e99328f93298da7305b8e61db3d8bd',
  queueMetrics: 'b3e42981b78a6775a52509316d9d3064df6190f6ddad34e6755658a09a0ffe71',
  rate: 'd912b98e8b7c42b4d72e5716826a1cdbd47fcb6d10fc0546ad99d73a417b28b9',
  ratedMine: 'c58011437fdd9012be13955361e0bbbf07a9ecfdf3f0f02fd74f75750a124b37',
  rating: '3b5be0d18f850e996a461314f9d8f1323e1846ab894ae271b426e1a8c5d7d282',
  ratingOps: '289930ec583d131f9259e969706341c15e7fdeb6dc8edff8f136c21c324da21c',
  ratingSummary: 'da9dfda9de934c255d5eb0b5eedb16b427f72ca338c0d8c9110557c427d520cd',
  readAccess: '748e6c3179f659b6dbe10cb1e2eb2ba83640c6ff943d63bd0a8baa2f33145a73',
  readDisclosure: 'aa15e019b865625ff908f86392bd70186801b0b236521b5c10e5709b163b31a8',
  recordVerificationCheck: 'fa6651b2cdd6a3dae3107a3185f09211efbea1ba664800f73dcd5c253aee832f',
  requestAccountFreeze: '7989e5a140cebc213d796783e1060ff50e109373a006dd332b1806fb57191b7f',
  requestForms: 'd69d6bfaeeb60626e1ee44f4813816a63529d6c3c09d444840f4f7a454fd069e',
  requestFormsAll: '59de4fe31709adf59f4f10e7d0a5988968872322ec5145d803184c10f1f1b7d0',
  requestSource: '542c5c98282ff7a0c50ac6f0bafcc9d4fee61d2290df92afe63cff407a94f863',
  requestTeam: '93ad4c81b0b2fe83fd631b57134536e0e7a5e742e93fc5252a3df32c89fdc518',
  requestWithdrawalFreeze: '29a84cde3a2347999ecfa39cd563d14da542d966683d4d1f6de0a7e02d59a4c3',
  responseTargets: 'cd952af09a004611fecc7d66ba7819a87d55a3aa4026e94db2eea24cff59a3e4',
  responseTargetsSave: '673f0fe3012ec77c39c55960e4c95aa4ec60e6dd29ec5a9cebee14d92aae0165',
  routingLog: 'c3c22ab7e0d7cc1a062780c801409129bd36f1fc83c5ce1f347fd870a2246841',
  routingOverview: '1e5a28e1afa6199bd4699733c749eba299ff76b9aec5050c2060bcab5304111a',
  routingRun: '0a887fb3ba5c43f7f7e7da96b796e357bd9b805c785905425c48c2dd06d70d6e',
  routingSetMode: '1ea026ce52e8233e1c0c3413f6ff4e8af2a1739fe306d95a8fb4a9eec691f4d8',
  routingWaiting: '6d7f1f7ae777b50dd590bd8efa3b43fe0ee5ba97d44fc8064649ec6a85ad28b9',
  'safety.complain': '7e9abc78bc7f7692b640e7be6bf21e8639a59107ee7d34fb73f645365b0e1201',
  'safety.mine': 'e50479de4078d945e01980f9028d1d1213329c066b3b22f181c591e318e841c5',
  'safety.mulePolicy': '70f2e237138237a4a0d9220467ff0021ae860d0d08cba13969f9e46b6f0df103',
  'safety.reportBereavement': '50699b0e2657b3667e56e6cfb285a32d23abb4d5073e5a69eb7d7cf444e51d66',
  'safety.reportScam': '466a42da88d617973b0726f41d15f53af93a659a75ad0ab72eaa0c729b26875a',
  searchKb: '8d95fe6ca1d6e79db262ddf80ba28f03df49f855142e5c6719ab719488614201',
  setAttachmentSettings: 'bfec30749131a0c66bc1ffb9709f16e015e11aa42d08bbed11600e37c48f7f8e',
  setContactChannels: '61b056edadc700e3f333d92bf34e0863b4972292caab5bfdc1e4195cce07b372',
  setHelpCentre: '899b975545797fb265180b7ba6aba4d7bd120bd0501be90ce70df27e7c4d182f',
  setHelpCentreTranslation: '3cd801017e919d437d62f13a12e1b9edca95d68e5864b7d84c5a34ef921895dd',
  setKbAudience: '2090e337287384d7619a81ecc98ade4abb1f09fdd2c6dbd77555f95bf6fcdaa5',
  setKbSegment: '01e8541dd11a8e8a442821e025aa84e1b98e7757ad5554032306f492e992d554',
  setProperties: '64b6e3bd8bbcf0536399325cfdd3b01dd24f0e406cdab704be99271011e6c7c9',
  setStatus: 'f0e60f44f7755b08f088f6f8de02e69a6363121c9f1c9410f5f154591ded407d',
  settle: '935313cef5ed44e6668729ec81869dd133188defe2d44ede3db2c08a773b7ae5',
  signature: '623e342f8fd6dd1f51ff2795f3e8e19cf8c1e3142038b1fd55a645db82346ece',
  signatureSet: '0e37d91893286a2c3be93571db152a2e4a8f345bf6baa38bd92c91b95776ec5c',
  staffAppoint: '9eba714b082500946a289de6c4f994dd756c52a851236abbb51f6c21169a8b10',
  staffAvailabilityLog: '173d5db8c917c9a2b88bd107d17fd1d61ae066ba86ed70275ad476998bdd6362',
  staffAvailabilityPolicy: 'b8a7c7f4c68d5ee8b569adb6e6b3978cf202064a2278ebbe14f2ec7d70f64865',
  staffHeartbeat: '001b1d068b2d240e59a9a7e51fef5148bda3685b3f16bc045d6d483a81269f0b',
  staffList: '4536a0c165f23d028a36678275a84278ac46aa70151869668ee2da7e89cb5810',
  staffSetAvailability: '858b27384ff71264c27ee3282f6db5d85c8a8702e134bfb23260d194d870853f',
  staffSetRouting: '130327bd12774d867e08a8b561f54e30924409f38837dcb9ec7778dc3dbc6a21',
  surveys: '44fb82a8cd16190a1fc7e754b731a2c801e328956274185ffed480b224264a91',
  ticketAttachments: 'bcd14b51f61238d5c51eeb9445f7255669d933d6cefbd431ec091a24d3782e65',
  ticketChartsLookup: 'caf0e270aded2d6a7aebd6dbf77e545670afa28b8a767da4130697a66ea8053c',
  ticketFieldValues: '58af59ade97686e6165a3d97e963e10c22f7efe0db12f205984e5b48673a3e2d',
  ticketLifecycle: '8933770396bf76f193708a800b2445fc53e579278b48b5b2d3e410f667264dc6',
  ticketLinks: '6397d8f28a1ef57e4048e03407df6a2b7364b16e1010e700fcd594cb2eb959a6',
  ticketOrder: 'a3dc9c86f1e6db3dfbf995d1dd46f8c3f96dd0c85895defec4e83af9b02972a4',
  ticketProperties: '2323cd1320e11fa7d800edf2d81734610d5fbb290520fd027bdc8114d883e945',
  ticketRouting: '33a827b306f77ad51a8017cb68cce60ea973922d0290728c2c98d11e5e658016',
  ticketSetGroup: '5e8e96ad5f8ebcba449e7a852d7d8e5b4c0f4fd12ff2873f7c2e683dda61d988',
  ticketSetRequiredSkill: '9950c6538054944bcdecb9864bb3af33f3274b88898ade1a121ee66cc434d8f7',
  unclaim: '509bac632b232df0b168cb28ea80ec44c70474ff414207af582f432e63730dfd',
  unpublishKb: '6bfd577198d45236f244a8782dec7d7eb5952a4635d869f4de4b91f92d6cefd2',
  verificationChecks: 'cd06c79a98ac80a2b3c2461db4e8065958c053b570e46cbdbfa9e9c608fd411b',
  viewsCounts: '2bdbdb17f067a6dedc1439620ad32c4fc0b841148c86a84648ab3818419ce56e',
  viewsDelete: 'f3fc61f93f365601a78a82291a36390d0134921b0445dad7e6c243a9a67b912b',
  viewsList: '7494f4880eb2ef7aac93532272c1b093ac67df14c2ad03cf5d6dddc9287379fb',
  viewsSave: '375f98a0ce57fe5fcfbb053f293a891085b69d5d604230aab12c28983275bee0',
  withdrawalFreezeRecords: '9424c93b957efe3c11640389ed9025aff6c0d9ef2f8f034405af31936266ebf8',
};

describe('the wire replay: svc-support answers as main did before its calls are moved', () => {
  it('every request in the matrix gets the recorded status and body, byte for byte (pinned by per-door SHA-256)', async () => {
    if (!db) throw new Error('no test database');
    const now = await replay(db.sql);
    expect(digestOf(now.callers)).toBe(EXPECTED_CALLERS_SHA256);
    expect(digestOf(now.inputs)).toBe(EXPECTED_INPUTS_SHA256);
    const grouped: Record<string, Record<string, { status: number; body: string }>> = {};
    for (const [k, v] of Object.entries(now.answers)) {
      const door = k.split(' ')[0]!;
      (grouped[door] ??= {})[k] = v;
    }
    expect(Object.keys(grouped).sort()).toEqual(Object.keys(EXPECTED_DOOR_SHA256).sort());
    const diffs = Object.entries(EXPECTED_DOOR_SHA256)
      .filter(([door, want]) => digestOf(grouped[door]) !== want)
      .map(([door, want]) => `${door}: sha256 ${digestOf(grouped[door])} != ${want}`);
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
