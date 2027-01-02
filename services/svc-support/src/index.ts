import { endsPlainly, messageOf } from '@intafaced/feature-kit';
import { databaseRetrySeconds, sslFor } from '@intafaced/db';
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
import { createSupportHttpApp } from './http-app.js';
import { SqlResponseTargetBook } from './response-targets.js';
import { SqlGroupBook } from './desk-groups.js';
import { SqlPropertiesBook } from './desk-properties.js';
import { SqlLifecycleBook } from './ticket-lifecycle.js';
import { JetStreamEventBus } from '@intafaced/events';
import { eventRatingRequestSink, RatingRequestOutbox, SqlRatingRequestBook } from './rating-request.js';
import { SqlStaffBook } from './desk-staff.js';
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
import { closeWhenAnswered, registerProcessHooks, startTelemetry } from '@intafaced/telemetry';
import { testAgeDoorOpen } from '@intafaced/service-kit';
import { ageGuestLink } from './test-age-door.js';

endsPlainly();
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
  infer: true,
  max: env.DATABASE_POOL_MAX,
  backoff: databaseRetrySeconds,
  idle_timeout: 30,
  ...sslFor(env.DATABASE_URL, env.DATABASE_SSL),
  connection: { search_path: 'support,public', application_name: env.SERVICE_NAME },
  onnotice: () => undefined,
});

await sql`SELECT 1 FROM support.tickets LIMIT 1`.catch((cause) => {
  throw new Error('support schema is missing — run migrations before starting svc-support', { cause });
});

await sql`SELECT 1 FROM support.ticket_events LIMIT 1`.catch((cause) => {
  throw new Error('support.ticket_events is missing — run its migrations before starting svc-support', { cause });
});

await sql`SELECT 1 FROM support.staff LIMIT 1`.catch((cause) => {
  throw new Error('support.staff is missing — run its migrations before starting svc-support', { cause });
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
      console.error('svc-support: event bus unreachable, rating requests stay pending', messageOf(err));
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
const staffBook = new SqlStaffBook(sql);
const groupBook = new SqlGroupBook(sql);
const support = new SupportService(
  store,
  staffBook,
  undefined,
  groupBook,
  env.SUPPORT_ALL_GROUPS_ROLES,
  new SqlPropertiesBook(sql),
  new SqlLifecycleBook(sql),
  ratingRequests,
  env.SUPPORT_COMMENT_CAP ?? null,
  env.SUPPORT_FRAUD_GROUP ?? null,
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
  guests,
  new VerificationChecks(checkBook, support, env.SUPPORT_VERIFICATION_ATTEMPTS ?? null),
  officialChannelsFromEnv(env.SUPPORT_OFFICIAL_CHANNELS),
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

await app.listen({ host: env.HTTP_HOST, port: env.HTTP_PORT });
app.log.info({ port: env.HTTP_PORT }, 'svc-support ready');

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
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void (async () => {
      clearInterval(sweepTimer);
      clearInterval(guestTimer);
      await closeWhenAnswered(app);
      await bus?.close();
      await sql.end({ timeout: 5 });
      process.exit(0);
    })();
  });
}
