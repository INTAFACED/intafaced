import { startCustodyLayer } from '../local-test-state.mjs';
import { loadProfile } from '../owner-settings.mjs';

/**
 * The stack's empty-catalogue profile: `LOCAL_STACK_SUPPORT_CATALOGUE=off` on a start or restart of support runs
 * svc-support on a database of its own, made new on each such start: svc-support's migrations, then every answer they
 * seed unpublished, so nothing is published (local-test-stack.mjs resetSupportEmptyCatalogue). /help can then be seen with
 * the whole library empty (J-support-public-01 #3) while the shared stack's answers stay where they are. The stack
 * records which database support runs on, and a start that wants the other one restarts support onto it.
 */
export const SUPPORT_EMPTY_CATALOGUE_DB = 'intafaced_local_test_support_empty';
export const supportCatalogueOff = (env = process.env) => env.LOCAL_STACK_SUPPORT_CATALOGUE === 'off';
/** `url` with its database name replaced by the empty-catalogue database's; the role, password, host, port and query stay. */
export function onEmptyCatalogueDb(url) {
  const u = new URL(url);
  u.pathname = `/${SUPPORT_EMPTY_CATALOGUE_DB}`;
  return u.toString();
}

export default ({ c, secrets, dbUrl, urlOf, PORTS, CUSTOMER_ORIGIN }) => ({
  name: 'support',
  env: () => ({
    ...c('svc-support', PORTS.support),
    DATABASE_URL: supportCatalogueOff() ? onEmptyCatalogueDb(dbUrl('svc_support', secrets)) : dbUrl('svc_support', secrets),
    IDENTITY_URL: urlOf('identity'),
    // A scam report names a transfer; svc-bank answers on its signed door whether this person sent it (J-bank-18 #3).
    BANK_URL: urlOf('bank'),
    // A request's links to the customer's own records (J-support-public-20 #1): svc-trade says whose an order is, svc-pay
    // whose a withdrawal or deposit is.
    TRADE_URL: urlOf('trade'),
    PAY_URL: urlOf('pay'),
    // The stack's one custody switch, as svc-ledger's (ledger.mjs). Off, as launch runs it, a linked withdrawal is the
    // customer's own venue withdrawal and svc-trade answers for it and where it went (J-support-public-20 #2).
    LEDGER_CUSTODY_LAYER: startCustodyLayer(),
    // LOCAL TEST only, the labelled value in tooling/profiles/test-owner-values/support.json: how many comments a
    // requester may add to one request. Production stays blank and every requester comment refuses
    // (support.comment_cap_unset) until the owner sets it. `LOCAL_STACK_SUPPORT_COMMENT_CAP=off` on a start or restart
    // leaves it blank, so that refusal can be seen in the running app too (J-support-public-09 #5).
    ...(process.env.LOCAL_STACK_SUPPORT_COMMENT_CAP === 'off' ? {} : { SUPPORT_COMMENT_CAP: '50' }),
    // LOCAL TEST only, labelled in the same file: how many saved desk views one person, and the whole desk, may keep.
    // Production stays blank and every save refuses (support.view_cap_unset) until the owner sets them.
    // LOCAL TEST only, labelled in the same file: how many requests one bulk change may take. Production stays blank and
    // every batch refuses (support.bulk_cap_unset) until the owner sets it. `LOCAL_STACK_SUPPORT_BULK_CAP=off` on a start
    // or restart leaves it blank, so that refusal can be seen in the running app too (J-support-public-11 #7).
    ...(process.env.LOCAL_STACK_SUPPORT_BULK_CAP === 'off' ? {} : { SUPPORT_BULK_CAP: '25' }),
    // `LOCAL_STACK_SUPPORT_VIEW_CAP=off` on a start or restart leaves both saved-view caps blank, so that refusal can be
    // seen in the running app too (J-support-public-10 #2).
    ...(process.env.LOCAL_STACK_SUPPORT_VIEW_CAP === 'off' ? {} : { SUPPORT_VIEW_PERSONAL_CAP: '20', SUPPORT_VIEW_SHARED_CAP: '20' }),
    // LOCAL TEST only, labelled in the same file: how many help-answer votes one account or browser may cast per window.
    // Production stays blank and every vote refuses (support.feedback_rate_limit_unset) until the owner sets both.
    SUPPORT_FEEDBACK_RATE_LIMIT: '5',
    SUPPORT_FEEDBACK_RATE_WINDOW_SECONDS: '3600',
    // LOCAL TEST only, labelled in the same file: how many live request forms and ticket fields the desk may keep.
    // Production stays blank and every definition refuses (support.form_cap_unset, support.field_cap_unset).
    SUPPORT_FORM_CAP: '50',
    SUPPORT_FIELD_CAP: '200',
    // LOCAL TEST only, labelled in the same file: the fewest characters a macro shortcode may have.
    // Production stays blank and every macro save refuses (support.shortcode_rule_unset) until the owner sets it.
    SUPPORT_MACRO_SHORTCODE_MIN: '2',
    // LOCAL TEST only, labelled in the same file: the desk group fraud reports go to (the journey makes it).
    // Production stays blank and every fraud report refuses (support.fraud_route_unset) until the owner names one.
    SUPPORT_FRAUD_GROUP: 'TEST Compliance',
    // LOCAL TEST only, labelled in the same file: a TEST official channel list (.invalid domains, `test: true`), so
    // /help/official-channels can show a domain on the list and one not on it (J-identity-13 #1). Production stays blank
    // and the page says the owner has not published the list. `LOCAL_STACK_SUPPORT_OFFICIAL_CHANNELS=off` on a restart
    // leaves it blank, so that state can be seen in the running app too.
    ...(process.env.LOCAL_STACK_SUPPORT_OFFICIAL_CHANNELS === 'off'
      ? {}
      : { SUPPORT_OFFICIAL_CHANNELS: loadProfile().values.SUPPORT_OFFICIAL_CHANNELS.value }),
    // LOCAL TEST only, labelled in the same file: a complaint's final-response limit in calendar days (J-bank-18 #5).
    // Production stays blank: complaints are still acknowledged and every deadline reads "not set" until the owner sets it.
    // `LOCAL_STACK_SUPPORT_COMPLAINT_RESPONSE_DAYS=off` on a restart leaves it blank, so that state shows in the running app.
    ...(process.env.LOCAL_STACK_SUPPORT_COMPLAINT_RESPONSE_DAYS === 'off'
      ? {}
      : { SUPPORT_COMPLAINT_RESPONSE_DAYS: loadProfile().values.SUPPORT_COMPLAINT_RESPONSE_DAYS.value }),
    // LOCAL TEST only, labelled in the same file: a TEST money-mule policy (J-bank-18 #3). Production stays blank and the
    // policy page says the owner has not published it. `LOCAL_STACK_SUPPORT_MULE_POLICY=off` on a restart leaves it blank.
    ...(process.env.LOCAL_STACK_SUPPORT_MULE_POLICY === 'off'
      ? {}
      : { SUPPORT_MULE_POLICY: loadProfile().values.SUPPORT_MULE_POLICY.value }),
    // LOCAL TEST only: leads see every group; an agent sees only its own groups' requests, as the desk scopes it. A
    // journey whose agent sees or works a request puts it in the agent's group first (J-support-public-10 #2, #3, #4, #8, #10).
    SUPPORT_ALL_GROUPS_ROLES: 'lead',
    // LOCAL TEST only: the owner's automatic-offline window is blank on the stack, as in production, so the directory says
    // automatic offline is not set. `LOCAL_STACK_SUPPORT_HEARTBEAT_WINDOW=<seconds>` on a restart of support sets a TEST
    // window, so a silent agent can be seen going offline (J-support-public-12 #1).
    ...(/^[1-9][0-9]{0,5}$/.test(process.env.LOCAL_STACK_SUPPORT_HEARTBEAT_WINDOW ?? '')
      ? { STAFF_HEARTBEAT_WINDOW_SECONDS: process.env.LOCAL_STACK_SUPPORT_HEARTBEAT_WINDOW }
      : {}),
    // LOCAL TEST only, labelled in the same file: what a customer reads of the desk's priority and type on their request.
    // Production stays blank and the customer reads neither (support.customer_properties_unset) until the owner chooses.
    SUPPORT_CUSTOMER_SEES: 'priority,type',
    // LOCAL TEST only, labelled in the same file: an in-memory file store and a scanner that blocks only the EICAR test
    // string, so a customer can attach a file in the running app (J-support-public-04 #3, #4). svc-support refuses both
    // unless APP_ENV is exactly dev or test; production stays blank and every attach refuses naming the missing piece.
    // `LOCAL_STACK_SUPPORT_ATTACHMENT_STORE=off` or `LOCAL_STACK_SUPPORT_MALWARE_SCANNER=off` on a restart of support
    // leaves that piece blank, as production is, so a journey sees the attach refuse naming it (J-support-public-04 #3).
    // `LOCAL_STACK_SUPPORT_SCAN_DELAY_MS` makes each check take that long, so a file is seen while it is being checked.
    ...(process.env.LOCAL_STACK_SUPPORT_ATTACHMENT_STORE === 'off' ? {} : { SUPPORT_ATTACHMENT_STORE: 'local-test-memory' }),
    ...(process.env.LOCAL_STACK_SUPPORT_MALWARE_SCANNER === 'off' ? {} : { SUPPORT_MALWARE_SCANNER: 'local-test-eicar' }),
    ...(/^[1-9][0-9]{0,4}$/.test(process.env.LOCAL_STACK_SUPPORT_SCAN_DELAY_MS ?? '') &&
    process.env.LOCAL_STACK_SUPPORT_MALWARE_SCANNER !== 'off'
      ? { SUPPORT_LOCAL_TEST_SCAN_DELAY_MS: process.env.LOCAL_STACK_SUPPORT_SCAN_DELAY_MS }
      : {}),
    // Guest requests (SP-tickets-01): the mail goes through svc-notify's guest verification door on svc-support's own
    // secret, to notify's LOCAL TEST outbox, with links that open this stack's customer app. `LOCAL_STACK_SUPPORT_GUEST_MAIL=off`
    // leaves the door unwired, so a guest request waits with vendor.email (J-support-public-03 #3), and a chat continued by
    // email answers vendor.email too.
    ...(process.env.LOCAL_STACK_SUPPORT_GUEST_MAIL === 'off'
      ? {}
      : {
          NOTIFY_URL: urlOf('notify'),
          NOTIFY_SUPPORT_SERVICE_SECRET: secrets.notifySupportService,
          // A signed-in customer's chat continued by email goes to identity's LOCAL TEST outbox (J-support-public-05 #7);
          // with guest mail off it answers vendor.email, as a stack with no mailbox does.
          SUPPORT_CHAT_EMAIL: 'identity',
        }),
    SUPPORT_PUBLIC_ORIGIN: CUSTOMER_ORIGIN,
    SUPPORT_GUEST_ADDRESS_KEY: secrets.supportGuestAddress,
    // LOCAL TEST only, labelled in the same file: the guest link lifetime, the per-address limit and its window, and how
    // long a guest's address is kept. Production stays blank and every guest request refuses by name until the owner sets
    // them. `LOCAL_STACK_SUPPORT_GUEST_RATE=off` leaves the limit blank (J-support-public-03 #5). An expired link (#7)
    // is a request aged through the TEST age door, below.
    SUPPORT_GUEST_LINK_TTL_MINUTES: '30',
    // The TEST age door (packages/service-kit test-age.ts): a journey makes one guest request's link expire now instead of
    // waiting it out (J-support-public-03 #7). svc-support refuses to start with it outside APP_ENV dev/test or under
    // NODE_ENV=production.
    TEST_AGE_DOOR: 'on',
    ...(process.env.LOCAL_STACK_SUPPORT_GUEST_RATE === 'off'
      ? {}
      : { SUPPORT_GUEST_RATE_LIMIT: '3', SUPPORT_GUEST_RATE_WINDOW_SECONDS: '3600' }),
    SUPPORT_GUEST_RETENTION_DAYS: '30',
    // LOCAL TEST only, labelled in the same file: live chat (J-support-public-05). The customer messages one chat may send
    // per window, how long an embedding page's identity claim works, and the pre-chat fields a guest is asked for.
    // Production stays blank: every chat refuses support.chat_rate_limit_unset and every claim
    // support.chat_identity_ttl_unset until the owner sets them, and a guest is asked for a first message only.
    SUPPORT_CHAT_RATE_LIMIT: '30',
    SUPPORT_CHAT_RATE_WINDOW_SECONDS: '60',
    SUPPORT_CHAT_IDENTITY_TTL_SECONDS: '300',
    SUPPORT_CHAT_PRECHAT_FIELDS: 'name,email',
  }),
});
