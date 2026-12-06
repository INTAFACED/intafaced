import postgres from 'postgres';
import { createIdentityWithdrawalFreezeClient, WithdrawalFreezes } from './withdrawal-freeze.js';
import { AccountFreezes, createIdentityAccountFreezeClient } from './account-freeze.js';
import { createPayOwnershipClient, SqlLinkBook, TicketLinks } from './ticket-links.js';
import { createHmac } from 'node:crypto';
import { createChatProfileClient, SqlChatBook, SupportChat } from './chat.js';
import { officialChannelsFromEnv } from './official-channels.js';
import { GuestRequests } from './guest-requests.js';
import { createIdentityLayoutsClient, createNotifyChartsClient } from './charts-lookup.js';
import { createGuestVerificationClient } from './guest-verification-client.js';
import { edgeTrustFromEnv } from '@intafaced/config';
import { createBankScamTransferClient } from '@intafaced/contracts/bank-scam-transfer';
import { createEdgeContext } from '@intafaced/contracts/edge';
import { s2sFromEnv } from '@intafaced/contracts/s2s-env';
import { env } from './env.js';
import { createAccountStateClient } from './account-state.js';
import { createTicketOrderClient, DarkTicketOrderSource } from './ticket-order.js';
import { createSupportHttpApp } from './http-app.js';
import { SqlContactBook } from './contact-channels.js';
import { SqlAttachmentSettingsBook } from './attachment-settings.js';
import { SqlResponseTargetBook } from './response-targets.js';
import { SqlSurveyBook } from './survey-settings.js';
import { SqlHelpCentreBook } from './help-centre.js';
import { RequestForms, SqlFormsStore } from './request-forms.js';
import { SqlKbLibraryBook } from './kb-library.js';
import { KbAuthoring } from './kb-authoring.js';
import { SqlKbReviewBook } from './kb-review.js';
import { createIdentityApprovalClient } from './action-approval-consume.js';
import { SqlGroupBook } from './desk-groups.js';
import { DeskRouting, SqlRoutingBook } from './desk-routing.js';
import { SqlViewBook } from './desk-views.js';
import { DeskMacros, SqlMacroBook } from './desk-macros.js';
import { SqlPropertiesBook } from './desk-properties.js';
import { SqlLifecycleBook } from './ticket-lifecycle.js';
import { JetStreamEventBus } from '@intafaced/events';
import { createIdentityChatMail, NO_CHAT_MAIL } from './chat-email.js';
import { eventRatingRequestSink, RatingRequestOutbox, SqlRatingRequestBook } from './rating-request.js';
import { SqlStaffBook } from './desk-staff.js';
import { UNCONFIGURED_ATTACHMENTS } from './attachments.js';
import { openLocalTestAttachments } from './local-test-attachments.js';
import { SupportService } from './support-service.js';
import { PostgresSupportStore } from './store.js';
import { createSupportRouter } from './router.js';
import { SqlCheckBook, VerificationChecks } from './verification-checks.js';
import { createReadOwners, createVenueLinksClient, createVenueWithdrawalsClient, ReadGrants, SqlReadGrantBook } from './read-grants.js';
import { SafetyCases, SqlSafetyBook } from './safety-cases.js';
import { createTicketKbLoopObserver } from './ticket-kb-loop-observation.js';
import { registerProcessHooks, startTelemetry } from '@intafaced/telemetry';
import { testAgeDoorOpen } from '@intafaced/service-kit';
import { ageGuestLink } from './test-age-door.js';

// §9 — register the TracerProvider before the first span is created.
registerProcessHooks(
  startTelemetry({
    serviceName: env.SERVICE_NAME,
    endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
    enabled: env.OTEL_ENABLED,
    environment: env.APP_ENV,
  }),
);

/**
 * svc-support — tickets + KB + operator queue (ops.support).
 * Durable Postgres store. No ledger. No balances.
 */
const testAgeDoor = testAgeDoorOpen(process.env);
const sql = postgres(env.DATABASE_URL, {
  max: env.DATABASE_POOL_MAX,
  ssl: env.DATABASE_SSL ? 'require' : false,
  connection: { search_path: 'support,public', application_name: env.SERVICE_NAME },
  onnotice: () => undefined,
});

await sql`SELECT 1 FROM support.tickets LIMIT 1`.catch(() => {
  throw new Error('support schema is missing — run migrations before starting svc-support');
});

// Migration 0001 is checked separately from 0000. A desk booting on 0000 alone
// would serve tickets and silently record no history — the audit trail would be
// permanently empty and nothing would say why, which is the failure mode this
// whole slice exists to remove.
await sql`SELECT 1 FROM support.ticket_events LIMIT 1`.catch(() => {
  throw new Error('support.ticket_events is missing — apply migration 0001 before starting svc-support');
});

await sql`SELECT 1 FROM support.kb_articles LIMIT 1`.catch(() => {
  throw new Error('support.kb_articles is missing — apply migration 0003 before starting svc-support');
});

await sql`SELECT 1 FROM support.staff LIMIT 1`.catch(() => {
  throw new Error('support.staff is missing — apply migration 0012 before starting svc-support');
});

await sql`SELECT 1 FROM support.contact_channels LIMIT 1`.catch(() => {
  throw new Error('support.contact_channels is missing — apply migration 0020 before starting svc-support');
});

await sql`SELECT audience FROM support.kb_article_versions LIMIT 1`.catch(() => {
  throw new Error('support.kb_article_versions.audience is missing — apply migration 0022 before starting svc-support');
});

await sql`SELECT scan_state FROM support.ticket_attachments LIMIT 1`.catch(() => {
  throw new Error('support.ticket_attachments.scan_state is missing — apply migration 0024 before starting svc-support');
});

await sql`SELECT uploaded_by FROM support.ticket_attachments LIMIT 1`.catch(() => {
  throw new Error('support.ticket_attachments.uploaded_by is missing — apply migration 0025 before starting svc-support');
});

await sql`SELECT 1 FROM support.attachment_settings_log LIMIT 1`.catch(() => {
  throw new Error('support.attachment_settings_log is missing — apply migration 0023 before starting svc-support');
});
await sql`SELECT 1 FROM support.survey_log LIMIT 1`.catch(() => {
  throw new Error('support.survey_log is missing — apply migration 0027 before starting svc-support');
});
await sql`SELECT 1 FROM support.help_centre_log LIMIT 1`.catch(() => {
  throw new Error('support.help_centre_log is missing — apply migration 0031 before starting svc-support');
});
await sql`SELECT 1 FROM support.request_definitions LIMIT 1`.catch(() => {
  throw new Error('support.request_definitions is missing — apply migration 20261024072429_request_forms before starting svc-support');
});
await sql`SELECT 1 FROM support.kb_library_log LIMIT 1`.catch(() => {
  throw new Error('support.kb_library_log is missing — apply migration 0032 before starting svc-support');
});

await sql`SELECT shortcode, title FROM support.desk_macros LIMIT 1`.catch(() => {
  throw new Error('support.desk_macros is missing — apply migration 20261029161000_desk_macros before starting svc-support');
});
await sql`SELECT 1 FROM support.desk_macro_log LIMIT 1`.catch(() => {
  throw new Error('support.desk_macro_log is missing — apply migration 20261029161000_desk_macros before starting svc-support');
});
await sql`SELECT 1 FROM support.staff_signatures LIMIT 1`.catch(() => {
  throw new Error('support.staff_signatures is missing — apply migration 20261029161000_desk_macros before starting svc-support');
});
await sql`SELECT visibility FROM support.comments LIMIT 1`.catch(() => {
  throw new Error('support.comments.visibility is missing — apply migration 20261029180000_internal_notes before starting svc-support');
});

await sql`SELECT 1 FROM support.guest_requests LIMIT 1`.catch(() => {
  throw new Error('support.guest_requests is missing — apply migration 20261031000000_guest_requests before starting svc-support');
});
if (
  env.NOTIFY_SUPPORT_SERVICE_SECRET &&
  [env.INTERNAL_SERVICE_SECRET, env.EDGE_PRINCIPAL_SECRET].includes(env.NOTIFY_SUPPORT_SERVICE_SECRET)
)
  throw new Error("NOTIFY_SUPPORT_SERVICE_SECRET must be svc-support's own secret for svc-notify, not a shared one");

await sql`SELECT 1 FROM support.rating_requests LIMIT 1`.catch(() => {
  throw new Error('support.rating_requests is missing — apply migration 0021 before starting svc-support');
});

/**
 * `ownedStreams: ['support']` — this process creates `INTAFACED_SUPPORT`. The one subject
 * on it says a request was resolved, so svc-notify can ask the customer to rate it. The bus
 * is connected on first need and again on each sweep until it answers: a bus that cannot be
 * reached leaves the asks pending in `support.rating_requests`, the desk still serves, and
 * they go out once it is back, with no restart.
 */
let bus: JetStreamEventBus | null = null;
let connecting: Promise<JetStreamEventBus | null> | null = null;
const connectBus = (): Promise<JetStreamEventBus | null> => {
  if (bus) return Promise.resolve(bus);
  connecting ??= JetStreamEventBus.connect({
    servers: env.NATS_URL,
    producer: env.SERVICE_NAME,
    streamPrefix: env.NATS_STREAM_PREFIX,
    ownedStreams: ['support'],
  })
    .then((connected) => (bus = connected))
    .catch((err: unknown) => {
      console.error('svc-support: event bus unreachable, rating requests stay pending', err);
      return null;
    })
    .finally(() => {
      connecting = null;
    });
  return connecting;
};
const attachmentSettings = new SqlAttachmentSettingsBook(sql);
const ratingRequests = new RatingRequestOutbox(new SqlRatingRequestBook(sql), async () => {
  const connected = await connectBus();
  return connected ? eventRatingRequestSink(connected) : null;
});

const store = new PostgresSupportStore(sql);
// Per-service keys (S2S v3): unset S2S_AUTH_MODE leaves the outgoing reads on the shared secret alone.
const s2s = s2sFromEnv(env, 'svc-support');
const s2sKey = s2s.signer && s2s.s2sMode ? { signer: s2s.signer, mode: s2s.s2sMode } : undefined;
// Account state is READ from svc-identity per request, never cached here.
const accounts = createAccountStateClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, s2sKey);
// Order status is READ from svc-trade per request. Unset TRADE_URL stays unknown.
const orders = env.TRADE_URL ? createTicketOrderClient(env.TRADE_URL, env.INTERNAL_SERVICE_SECRET, s2sKey) : new DarkTicketOrderSource();
// Both adapters stay blank unless a LOCAL-TEST name is set, and that is refused outside dev and test (attach then refuses).
const testAttachments = openLocalTestAttachments({
  appEnv: process.env.APP_ENV,
  store: env.SUPPORT_ATTACHMENT_STORE,
  scanner: env.SUPPORT_MALWARE_SCANNER,
  scanDelayMs: env.SUPPORT_LOCAL_TEST_SCAN_DELAY_MS,
});
// Third argument is the attachment desk; its size and type limits come from the owner's settings. Staff is fourth, orders fifth, then the blank-by-default staff heartbeat window.
// One staff book and one group book, shared by the desk and its routing (SP-routing-01).
const staffBook = new SqlStaffBook(sql);
const groupBook = new SqlGroupBook(sql);
const support = new SupportService(
  store,
  accounts,
  { ...UNCONFIGURED_ATTACHMENTS, store: testAttachments.store, scanner: testAttachments.scanner },
  staffBook,
  orders,
  env.STAFF_HEARTBEAT_WINDOW_SECONDS ?? null,
  undefined,
  groupBook,
  env.SUPPORT_ALL_GROUPS_ROLES,
  new SqlPropertiesBook(sql),
  new SqlLifecycleBook(sql),
  ratingRequests,
  attachmentSettings,
  env.SUPPORT_BULK_CAP ?? null,
  {
    feedbackRateLimit: env.SUPPORT_FEEDBACK_RATE_LIMIT ?? null,
    feedbackRateWindowSeconds: env.SUPPORT_FEEDBACK_RATE_WINDOW_SECONDS ?? null,
    assistantModel: env.SUPPORT_ASSISTANT_MODEL ?? null,
    searchQueryMax: env.SUPPORT_SEARCH_QUERY_MAX ?? null,
  },
  env.SUPPORT_COMMENT_CAP ?? null,
  new SqlViewBook(sql, {
    personal: env.SUPPORT_VIEW_PERSONAL_CAP ?? null,
    shared: env.SUPPORT_VIEW_SHARED_CAP ?? null,
  }),
  env.SUPPORT_FRAUD_GROUP ?? null,
  env.SUPPORT_CUSTOMER_SEES ?? null,
);
// Guest requests (SP-tickets-01): mail goes through svc-notify's guest verification door on svc-support's own secret.
const guests = new GuestRequests(
  sql,
  support,
  createGuestVerificationClient({ notifyUrl: env.NOTIFY_URL, secret: env.NOTIFY_SUPPORT_SERVICE_SECRET, s2s: s2sKey }),
  {
    linkTtlMinutes: env.SUPPORT_GUEST_LINK_TTL_MINUTES ?? null,
    rateLimit: env.SUPPORT_GUEST_RATE_LIMIT ?? null,
    rateWindowSeconds: env.SUPPORT_GUEST_RATE_WINDOW_SECONDS ?? null,
    retentionDays: env.SUPPORT_GUEST_RETENTION_DAYS ?? null,
    addressKey: env.SUPPORT_GUEST_ADDRESS_KEY ?? null,
    publicOrigin: env.SUPPORT_PUBLIC_ORIGIN ?? null,
  },
);
const routing = new DeskRouting(
  new SqlRoutingBook(sql),
  staffBook,
  groupBook,
  support,
  env.STAFF_HEARTBEAT_WINDOW_SECONDS ?? null,
  env.SUPPORT_ROUTING_SWEEP_SECONDS ?? null,
);
const contactBook = new SqlContactBook(sql);
// Live chat (SP-chat-01): the profile type is read from svc-identity per chat; claims are signed with a key derived from
// the internal secret, which never leaves this process.
const chat = new SupportChat(
  new SqlChatBook(sql),
  support,
  createChatProfileClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, s2sKey),
  {
    rateLimit: env.SUPPORT_CHAT_RATE_LIMIT ?? null,
    rateWindowSeconds: env.SUPPORT_CHAT_RATE_WINDOW_SECONDS ?? null,
    identityTtlSeconds: env.SUPPORT_CHAT_IDENTITY_TTL_SECONDS ?? null,
    prechatFields: env.SUPPORT_CHAT_PRECHAT_FIELDS,
    addressKey: env.SUPPORT_GUEST_ADDRESS_KEY ?? null,
    retentionDays: env.SUPPORT_GUEST_RETENTION_DAYS ?? null,
    guestRateLimit: env.SUPPORT_GUEST_RATE_LIMIT ?? null,
    guestRateWindowSeconds: env.SUPPORT_GUEST_RATE_WINDOW_SECONDS ?? null,
    claimSecret: createHmac('sha256', env.INTERNAL_SERVICE_SECRET).update('svc-support.chat.v1').digest('hex'),
  },
  async () => (await contactBook.get()).chatHours,
  undefined,
  // Continue by email (chat-email.ts): identity mails the customer's own proved address. Blank answers vendor.email.
  env.SUPPORT_CHAT_EMAIL === 'identity' ? createIdentityChatMail(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, s2sKey) : NO_CHAT_MAIL,
);
const loop = createTicketKbLoopObserver();
// A request's links to the customer's own records (J-support-public-20 #1): svc-trade says whose an order is, svc-pay whose
// a withdrawal or deposit is (custody on). An owner with no URL leaves its links refused as unverifiable.
const linkBook = new SqlLinkBook(sql);
const checkBook = new SqlCheckBook(sql);
// With the custody layer off, as launch runs, svc-pay keeps no withdrawal of the customer's: a withdrawal is one their own
// wallet signed on their venue account, and svc-trade says whose it is and where it goes. Null with no TRADE_URL:
// such a link refuses as unverifiable, and its destination read names svc-trade.
const venueWithdrawals =
  env.LEDGER_CUSTODY_LAYER === 'off'
    ? createVenueWithdrawalsClient({ tradeUrl: env.TRADE_URL, internalSecret: env.INTERNAL_SERVICE_SECRET, s2s: s2sKey })
    : undefined;
const links = new TicketLinks(
  linkBook,
  support,
  env.TRADE_URL ? orders : null,
  env.PAY_URL ? createPayOwnershipClient(env.PAY_URL, env.INTERNAL_SERVICE_SECRET, s2sKey) : null,
  undefined,
  env.LEDGER_CUSTODY_LAYER === 'off' ? (venueWithdrawals ?? (async () => null)) : null,
  // Custody off, an order or a deposit is the customer's own venue one, and svc-trade says whose and whether an order's
  // outcome is unresolved. Null with no TRADE_URL: such a link refuses as unverifiable.
  env.LEDGER_CUSTODY_LAYER === 'off'
    ? (createVenueLinksClient({ tradeUrl: env.TRADE_URL, internalSecret: env.INTERNAL_SERVICE_SECRET, s2s: s2sKey }) ?? (async () => null))
    : null,
);
support.useRecoveryLinks(() => links.recoveryTickets());
support.useResponseTargets(new SqlResponseTargetBook(sql));
// A customer's alerts and layouts for a ticket (J-charts-desk-19 #1): read per lookup from svc-notify and svc-identity on
// svc-support's own credentials. No notify address or secret leaves the alerts unwired, and the lookup says so.
support.useChartsSources({
  alerts: createNotifyChartsClient({ notifyUrl: env.NOTIFY_URL, secret: env.NOTIFY_SUPPORT_SERVICE_SECRET, s2s: s2sKey }),
  layouts: createIdentityLayoutsClient({ identityUrl: env.IDENTITY_URL, secret: env.INTERNAL_SERVICE_SECRET, s2s: s2sKey }),
});
const appRouter = createSupportRouter(
  support,
  loop,
  env.INTERNAL_SERVICE_SECRET,
  support,
  contactBook,
  attachmentSettings,
  new SqlSurveyBook(sql, undefined, env.SUPPORT_SURVEY_CAP ?? null),
  createIdentityApprovalClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, s2sKey),
  new SqlHelpCentreBook(sql),
  new SqlKbLibraryBook(sql),
  new RequestForms(new SqlFormsStore(sql), { forms: env.SUPPORT_FORM_CAP ?? null, fields: env.SUPPORT_FIELD_CAP ?? null }),
  new DeskMacros(new SqlMacroBook(sql), support, env.SUPPORT_MACRO_SHORTCODE_MIN ?? null),
  new KbAuthoring(store, new SqlKbReviewBook(sql)),
  guests,
  env.SUPPORT_KB_SEGMENT_CAP ?? null,
  // Checks the customer can confirm: no owner serves the desk a check door yet (svc-identity, svc-trade, svc-pay), so none
  // is wired and every check refuses naming its owner. The reads open on the customer's own grant (`reads`, below).
  new VerificationChecks(checkBook, support, env.SUPPORT_VERIFICATION_ATTEMPTS ?? null),
  officialChannelsFromEnv(env.SUPPORT_OFFICIAL_CHANNELS),
  // Complaints and bereavement reports (BK-safe-03): the deadline limit is the owner's; blank reads "not set".
  new SafetyCases(
    new SqlSafetyBook(sql),
    support,
    env.SUPPORT_COMPLAINT_RESPONSE_DAYS ?? null,
    undefined,
    // A scam report's transfer is checked with svc-bank (J-bank-18 #3); unset BANK_URL leaves every report unchecked.
    createBankScamTransferClient({ bankUrl: env.BANK_URL, secret: env.INTERNAL_SERVICE_SECRET, s2s: s2sKey }),
    // The owner's money-mule policy (J-bank-18 #3); blank reads "not published".
    env.SUPPORT_MULE_POLICY ?? null,
  ),
  chat,
  routing,
  // Withdrawal freezes (J-support-public-20 #7): svc-identity records each one.
  new WithdrawalFreezes(support, createIdentityWithdrawalFreezeClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, s2sKey)),
  links,
  // The customer's grant for support to read (J-support-public-20 #2): svc-trade answers the balance, svc-pay where each
  // linked withdrawal goes. An owner with no URL leaves its read refused, naming it.
  new ReadGrants({
    book: new SqlReadGrantBook(sql),
    support,
    linkedWithdrawals: async (ticketId) =>
      (await linkBook.list(ticketId)).filter((link) => link.kind === 'withdrawal').map((link) => link.recordId),
    owners: createReadOwners({
      tradeUrl: env.TRADE_URL,
      payUrl: env.PAY_URL,
      internalSecret: env.INTERNAL_SERVICE_SECRET,
      s2s: s2sKey,
      venueWithdrawals,
    }),
    audit: (row) => checkBook.audit(row),
  }),
  // Account freezes (J-support-public-20 #7): svc-identity records each one and announces it to revoke agent permissions.
  new AccountFreezes(support, createIdentityAccountFreezeClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, s2sKey)),
);
const edgeContext = createEdgeContext({
  secret: env.EDGE_PRINCIPAL_SECRET,
  ...edgeTrustFromEnv(env),
  serviceName: env.SERVICE_NAME,
});

const app = await createSupportHttpApp({
  router: appRouter,
  edgeContext,
  serviceName: env.SERVICE_NAME,
  identitySecret: env.INTERNAL_SERVICE_SECRET,
  loop,
  logLevel: env.LOG_LEVEL,
  testAge: {
    open: testAgeDoor,
    internalSecret: env.INTERNAL_SERVICE_SECRET,
    s2s: s2s.serviceVerifier && s2s.s2sMode ? { verifier: s2s.serviceVerifier, mode: s2s.s2sMode } : undefined,
    subjects: { guest_link: ageGuestLink(sql) },
  },
});

await app.listen({ host: env.HTTP_HOST, port: env.HTTP_PORT });
app.log.info({ port: env.HTTP_PORT }, 'svc-support ready');

// Publish asks a crash or a bus outage left pending: once now, then each minute.
const sweep = (): void => void ratingRequests.flush().catch((err: unknown) => app.log.warn({ err }, 'rating request sweep failed'));
sweep();
const sweepTimer = setInterval(sweep, 60_000);
// Guest addresses past the owner's retention are erased, here and in svc-notify: once now, then each hour.
const eraseGuests = (): void => {
  void guests.eraseDue().catch((err: unknown) => app.log.warn({ err }, 'guest erase sweep failed'));
  void chat.eraseDue().catch((err: unknown) => app.log.warn({ err }, 'chat enquiry erase sweep failed'));
};
eraseGuests();
const guestTimer = setInterval(eraseGuests, 3_600_000);
guestTimer.unref();
sweepTimer.unref();
// The routing worker's sweep re-selects waiting requests by state, at the owner's interval; blank runs none.
if (env.SUPPORT_ROUTING_SWEEP_SECONDS) {
  // One sweep at a time: a pass still running when the next tick comes is not joined by a second one.
  let sweeping = false;
  const routingTimer = setInterval(() => {
    if (sweeping) return;
    sweeping = true;
    routing
      .routeGroup()
      .catch((err: unknown) => app.log.error({ err }, 'routing sweep failed'))
      .finally(() => {
        sweeping = false;
      });
  }, env.SUPPORT_ROUTING_SWEEP_SECONDS * 1000);
  routingTimer.unref();
}

// Held attachments: scanned again only when the owner has set both the interval and the batch. Blank runs no pass.
let rescanTimer: NodeJS.Timeout | null = null;
if (env.SUPPORT_ATTACHMENT_RESCAN_SECONDS && env.SUPPORT_ATTACHMENT_RESCAN_BATCH) {
  const batch = env.SUPPORT_ATTACHMENT_RESCAN_BATCH;
  const rescan = (): void =>
    void support.rescanHeldAttachments(batch).catch((err: unknown) => app.log.warn({ err }, 'attachment rescan failed'));
  rescanTimer = setInterval(rescan, env.SUPPORT_ATTACHMENT_RESCAN_SECONDS * 1000);
  rescanTimer.unref();
}

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void (async () => {
      clearInterval(sweepTimer);
      clearInterval(guestTimer);
      if (rescanTimer) clearInterval(rescanTimer);
      await app.close();
      await bus?.close();
      await sql.end({ timeout: 5 });
      process.exit(0);
    })();
  });
}
