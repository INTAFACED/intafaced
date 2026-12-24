import postgres from 'postgres';
import { createIdentityWithdrawalFreezeClient, WithdrawalFreezes } from './withdrawal-freeze.js';
import { AccountFreezes, createIdentityAccountFreezeClient } from './account-freeze.js';
import { SqlLinkBook, TicketLinks } from './ticket-links.js';
import { officialChannelsFromEnv } from './official-channels.js';
import { GuestRequests } from './guest-requests.js';
import { createGuestVerificationClient } from './guest-verification-client.js';
import { edgeTrustFromEnv } from '@intafaced/config';
import { createEdgeContext } from '@intafaced/contracts/edge';
import { s2sFromEnv } from '@intafaced/contracts/s2s-env';
import { env } from './env.js';
import { createAccountStateClient } from './account-state.js';
import { createSupportHttpApp } from './http-app.js';
import { SqlContactBook } from './contact-channels.js';
import { SqlAttachmentSettingsBook } from './attachment-settings.js';
import { SqlResponseTargetBook } from './response-targets.js';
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
import { eventRatingRequestSink, RatingRequestOutbox, SqlRatingRequestBook } from './rating-request.js';
import { SqlStaffBook } from './desk-staff.js';
import { UNCONFIGURED_ATTACHMENTS } from './attachments.js';
import { openLocalTestAttachments, withTestLimits } from './local-test-attachments.js';
import { SupportService } from './support-service.js';
import { PostgresSupportStore } from './store.js';
import { createSupportRouter } from './router.js';
import { SqlCheckBook, VerificationChecks } from './verification-checks.js';
import {
  createReadOwners,
  createLinkedRecordsClient,
  createVenueLinksClient,
  createVenueWithdrawalsClient,
  ReadGrants,
  SqlReadGrantBook,
} from './read-grants.js';
import { createTicketKbLoopObserver } from './ticket-kb-loop-observation.js';
import { registerProcessHooks, startTelemetry } from '@intafaced/telemetry';
import { testAgeDoorOpen } from '@intafaced/service-kit';
import { ageGuestLink } from './test-age-door.js';

registerProcessHooks(
  startTelemetry({
    serviceName: env.SERVICE_NAME,
    endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
    enabled: env.OTEL_ENABLED,
    environment: env.APP_ENV,
  }),
);

const testAgeDoor = testAgeDoorOpen(process.env);
const sql = postgres(env.DATABASE_URL, {
  max: env.DATABASE_POOL_MAX,
  idle_timeout: 60,
  ssl: env.DATABASE_SSL ? 'require' : false,
  connection: { search_path: 'support,public', application_name: env.SERVICE_NAME },
  onnotice: () => undefined,
});

await sql`SELECT 1 FROM support.tickets LIMIT 1`.catch((cause) => {
  throw new Error('support schema is missing — run migrations before starting svc-support', { cause });
});

await sql`SELECT 1 FROM support.ticket_events LIMIT 1`.catch((cause) => {
  throw new Error('support.ticket_events is missing — run its migrations before starting svc-support', { cause });
});

await sql`SELECT 1 FROM support.kb_articles LIMIT 1`.catch((cause) => {
  throw new Error('support.kb_articles is missing — run its migrations before starting svc-support', { cause });
});

await sql`SELECT 1 FROM support.staff LIMIT 1`.catch((cause) => {
  throw new Error('support.staff is missing — run its migrations before starting svc-support', { cause });
});

await sql`SELECT 1 FROM support.contact_channels LIMIT 1`.catch((cause) => {
  throw new Error('support.contact_channels is missing — run its migrations before starting svc-support', { cause });
});

await sql`SELECT audience FROM support.kb_article_versions LIMIT 1`.catch((cause) => {
  throw new Error('support.kb_article_versions.audience is missing — run its migrations before starting svc-support', { cause });
});

await sql`SELECT scan_state FROM support.ticket_attachments LIMIT 1`.catch((cause) => {
  throw new Error('support.ticket_attachments.scan_state is missing — run its migrations before starting svc-support', { cause });
});

await sql`SELECT uploaded_by FROM support.ticket_attachments LIMIT 1`.catch((cause) => {
  throw new Error('support.ticket_attachments.uploaded_by is missing — run its migrations before starting svc-support', { cause });
});

await sql`SELECT 1 FROM support.attachment_settings_log LIMIT 1`.catch((cause) => {
  throw new Error('support.attachment_settings_log is missing — run its migrations before starting svc-support', { cause });
});
await sql`SELECT 1 FROM support.help_centre_log LIMIT 1`.catch((cause) => {
  throw new Error('support.help_centre_log is missing — run its migrations before starting svc-support', { cause });
});
await sql`SELECT 1 FROM support.request_definitions LIMIT 1`.catch((cause) => {
  throw new Error('support.request_definitions is missing — run its migrations before starting svc-support', {
    cause,
  });
});
await sql`SELECT 1 FROM support.kb_library_log LIMIT 1`.catch((cause) => {
  throw new Error('support.kb_library_log is missing — run its migrations before starting svc-support', { cause });
});

await sql`SELECT shortcode, title FROM support.desk_macros LIMIT 1`.catch((cause) => {
  throw new Error('support.desk_macros is missing — run its migrations before starting svc-support', { cause });
});
await sql`SELECT 1 FROM support.desk_macro_log LIMIT 1`.catch((cause) => {
  throw new Error('support.desk_macro_log is missing — run its migrations before starting svc-support', { cause });
});
await sql`SELECT 1 FROM support.staff_signatures LIMIT 1`.catch((cause) => {
  throw new Error('support.staff_signatures is missing — run its migrations before starting svc-support', {
    cause,
  });
});
await sql`SELECT visibility FROM support.comments LIMIT 1`.catch((cause) => {
  throw new Error('support.comments.visibility is missing — run its migrations before starting svc-support', {
    cause,
  });
});

await sql`SELECT 1 FROM support.guest_requests LIMIT 1`.catch((cause) => {
  throw new Error('support.guest_requests is missing — run its migrations before starting svc-support', {
    cause,
  });
});
if (
  env.NOTIFY_SUPPORT_SERVICE_SECRET &&
  [env.INTERNAL_SERVICE_SECRET, env.EDGE_PRINCIPAL_SECRET].includes(env.NOTIFY_SUPPORT_SERVICE_SECRET)
)
  throw new Error("NOTIFY_SUPPORT_SERVICE_SECRET must be svc-support's own secret for svc-notify, not a shared one");

await sql`SELECT 1 FROM support.rating_requests LIMIT 1`.catch((cause) => {
  throw new Error('support.rating_requests is missing — run its migrations before starting svc-support', { cause });
});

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
const ratingRequests = new RatingRequestOutbox(new SqlRatingRequestBook(sql), async () => {
  const connected = await connectBus();
  return connected ? eventRatingRequestSink(connected) : null;
});

const store = new PostgresSupportStore(sql);
const s2s = s2sFromEnv(env, 'svc-support');
const s2sKey = s2s.signer && s2s.s2sMode ? { signer: s2s.signer, mode: s2s.s2sMode } : undefined;
const accounts = createAccountStateClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, s2sKey);
const testAttachments = openLocalTestAttachments({
  appEnv: process.env.APP_ENV,
  store: env.SUPPORT_ATTACHMENT_STORE,
  scanner: env.SUPPORT_MALWARE_SCANNER,
  scanDelayMs: env.SUPPORT_LOCAL_TEST_SCAN_DELAY_MS,
  limits: env.SUPPORT_LOCAL_TEST_ATTACHMENT_LIMITS,
});
const attachmentSettings = withTestLimits(new SqlAttachmentSettingsBook(sql), testAttachments.limits);
const staffBook = new SqlStaffBook(sql);
const groupBook = new SqlGroupBook(sql);
const support = new SupportService(
  store,
  accounts,
  { ...UNCONFIGURED_ATTACHMENTS, store: testAttachments.store, scanner: testAttachments.scanner },
  staffBook,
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
const loop = createTicketKbLoopObserver();
const linkBook = new SqlLinkBook(sql);
const checkBook = new SqlCheckBook(sql);
const venueRecords = { tradeUrl: env.TRADE_URL, internalSecret: env.INTERNAL_SERVICE_SECRET, s2s: s2sKey };
const venueWithdrawals = createVenueWithdrawalsClient(venueRecords);
const links = new TicketLinks(
  linkBook,
  support,
  venueWithdrawals ?? undefined,
  createVenueLinksClient(venueRecords) ?? undefined,
  createLinkedRecordsClient(venueRecords) ?? undefined,
);
support.useRecoveryLinks(() => links.recoveryTickets());
support.useResponseTargets(new SqlResponseTargetBook(sql));
const appRouter = createSupportRouter(
  support,
  loop,
  support,
  new SqlContactBook(sql),
  attachmentSettings,
  createIdentityApprovalClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, s2sKey),
  new SqlHelpCentreBook(sql),
  new SqlKbLibraryBook(sql),
  new RequestForms(new SqlFormsStore(sql), { forms: env.SUPPORT_FORM_CAP ?? null, fields: env.SUPPORT_FIELD_CAP ?? null }),
  new DeskMacros(new SqlMacroBook(sql), support, env.SUPPORT_MACRO_SHORTCODE_MIN ?? null),
  new KbAuthoring(store, new SqlKbReviewBook(sql)),
  guests,
  new VerificationChecks(checkBook, support, env.SUPPORT_VERIFICATION_ATTEMPTS ?? null),
  officialChannelsFromEnv(env.SUPPORT_OFFICIAL_CHANNELS),
  env.SUPPORT_MULE_POLICY ?? null,
  routing,
  new WithdrawalFreezes(support, createIdentityWithdrawalFreezeClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, s2sKey)),
  links,
  new ReadGrants({
    book: new SqlReadGrantBook(sql),
    support,
    linkedWithdrawals: async (ticketId) =>
      (await linkBook.list(ticketId)).filter((link) => link.kind === 'withdrawal').map((link) => link.recordId),
    owners: createReadOwners({
      tradeUrl: env.TRADE_URL,
      internalSecret: env.INTERNAL_SERVICE_SECRET,
      s2s: s2sKey,
      venueWithdrawals,
    }),
    audit: (row) => checkBook.audit(row),
  }),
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

let wakeSupportTimers: () => void = () => undefined;
app.addHook('onResponse', (req, _reply, done) => {
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') wakeSupportTimers();
  done();
});

await app.listen({ host: env.HTTP_HOST, port: env.HTTP_PORT });
app.log.info({ port: env.HTTP_PORT }, 'svc-support ready');

interface SupportAdaptiveTimerOptions {
  readonly baseMs: number;
  readonly maxIdleMs: number;
  readonly run: () => Promise<boolean>;
  readonly onError: (err: unknown) => void;
}

function startSupportAdaptiveTimer(opts: SupportAdaptiveTimerOptions): { wake: () => void; stop: () => void } {
  const { baseMs, maxIdleMs, run, onError } = opts;
  let stopped = false;
  let running = false;
  let timer: NodeJS.Timeout | null = null;
  let currentMs = baseMs;
  let idleStreak = 0;
  let wakeQueued = false;

  const schedule = (delayMs: number) => {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(tick, delayMs);
    timer.unref();
  };

  const tick = () => {
    timer = null;
    if (stopped || running) return;
    running = true;
    wakeQueued = false;
    run()
      .then(
        (didWork) => {
          if (didWork || wakeQueued) {
            idleStreak = 0;
            currentMs = baseMs;
          } else {
            idleStreak += 1;
            currentMs = idleStreak >= 2 ? Math.min(currentMs * 2, maxIdleMs) : baseMs;
          }
        },
        (err: unknown) => {
          onError(err);
          idleStreak = 0;
          currentMs = baseMs;
        },
      )
      .finally(() => {
        running = false;
        if (!stopped) schedule(wakeQueued ? 0 : currentMs);
      });
  };

  schedule(baseMs);
  return {
    wake() {
      if (stopped || maxIdleMs <= baseMs) return;
      idleStreak = 0;
      const wasBackedOff = currentMs > baseMs;
      currentMs = baseMs;
      if (running) wakeQueued = true;
      else if (wasBackedOff) schedule(0);
    },
    stop() {
      stopped = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    },
  };
}

const sweep = (): void => void ratingRequests.flush().catch((err: unknown) => app.log.warn({ err }, 'rating request sweep failed'));
sweep();
const sweepTimer = setInterval(sweep, 60_000);
const eraseGuests = (): void => {
  void guests.eraseDue().catch((err: unknown) => app.log.warn({ err }, 'guest erase sweep failed'));
};
eraseGuests();
const guestTimer = setInterval(eraseGuests, 3_600_000);
guestTimer.unref();
sweepTimer.unref();

const routingTimer = env.SUPPORT_ROUTING_SWEEP_SECONDS
  ? startSupportAdaptiveTimer({
      baseMs: env.SUPPORT_ROUTING_SWEEP_SECONDS * 1000,
      maxIdleMs: Math.max(env.SUPPORT_ROUTING_SWEEP_SECONDS * 1000, 30_000),
      run: async () => (await routing.routeGroup()).length > 0,
      onError: (err) => app.log.error({ err }, 'routing sweep failed'),
    })
  : null;

const rescanTimer =
  env.SUPPORT_ATTACHMENT_RESCAN_SECONDS && env.SUPPORT_ATTACHMENT_RESCAN_BATCH
    ? (() => {
        const batch = env.SUPPORT_ATTACHMENT_RESCAN_BATCH;
        return startSupportAdaptiveTimer({
          baseMs: env.SUPPORT_ATTACHMENT_RESCAN_SECONDS * 1000,
          maxIdleMs: Math.max(env.SUPPORT_ATTACHMENT_RESCAN_SECONDS * 1000, 60_000),
          run: async () => {
            const res = await support.rescanHeldAttachments(batch);
            return res.clean + res.blocked + res.held > 0;
          },
          onError: (err) => app.log.warn({ err }, 'attachment rescan failed'),
        });
      })()
    : null;

wakeSupportTimers = () => {
  routingTimer?.wake();
  rescanTimer?.wake();
};

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void (async () => {
      clearInterval(sweepTimer);
      clearInterval(guestTimer);
      routingTimer?.stop();
      rescanTimer?.stop();
      await app.close();
      await bus?.close();
      await sql.end({ timeout: 5 });
      process.exit(0);
    })();
  });
}
