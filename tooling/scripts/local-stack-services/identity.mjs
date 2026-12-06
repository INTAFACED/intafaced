import { createHmac } from 'node:crypto';
import { loadProfile } from '../owner-settings.mjs';
import path from 'node:path';
import { confirmFounderEmails } from '../local-test-founders.mjs';
import { founderTotp, makeContext } from '../local-test-gates.mjs';
import { LOCAL_TEST_DEVICE_KEY } from '../local-test-device.mjs';

/**
 * LOCAL TEST ONLY. The one TEST membership tier identity publishes when it starts or restarts with
 * `LOCAL_STACK_IDENTITY_MEMBERSHIP=test` (J-wallet-01 #6, "with config set, the tier"). It is not an owner decision:
 * without the switch the tiers stay blank, as production is until the owner publishes them. It lives here, not in the
 * profile file, because a rig loads that file whole and every other journey must see membership not offered.
 */
export const TEST_MEMBERSHIP_TIERS = Object.freeze([
  Object.freeze({
    id: 'test-plus',
    name: 'TEST Plus',
    price: '9.99',
    assetId: 'USDT',
    periodDays: 30,
    perks: Object.freeze(['TEST perk: not an owner decision']),
  }),
]);

/** One labelled TEST value from this service's profile file; a missing one names the file instead of a bare TypeError. */
function testValue(name) {
  const entry = loadProfile().values[name];
  if (!entry) throw new Error(`${name} is missing from tooling/profiles/test-owner-values/identity.json.`);
  return entry.value;
}

/**
 * LOCAL TEST ONLY. A founder's address is confirmed like anyone's, so a new browser in the console is mailed its approval
 * code. Only a console sign-in from a new browser needs it, so a failure is named and the stack still starts.
 */
export async function confirmLocalFounderEmails({ STATE, marker, edgeUrl, say }) {
  let ctx;
  try {
    await confirmFounderEmails({
      stateDir: STATE,
      marker,
      edgeUrl,
      log: say,
      signIn: async (f) => {
        ctx ??= await makeContext({ log: () => {} });
        const login = await ctx.edge.mutate('identity', 'auth.login', {
          identifier: f.handle,
          password: f.password,
          totpCode: await founderTotp(ctx, f.key, f.totpSecret),
          deviceKey: LOCAL_TEST_DEVICE_KEY,
        });
        const token = login.json?.result?.data?.accessToken;
        if (typeof token !== 'string') throw new Error(`founder ${f.key} could not sign in to confirm their email (${login.status})`);
        return token;
      },
    });
  } catch (err) {
    say(
      `  founders: email addresses not confirmed, so a new browser in the console gets no mailed code: ${err instanceof Error ? err.message : err}`,
    );
  }
}

/**
 * `LOCAL_STACK_IDENTITY_SCREENING` on a start or restart picks identity's blocked-countries list. It only ever leaves the
 * caller's list out; it never writes a list of its own.
 * - `unset`: no list at all, as a build is before the owner sets one: the unsigned rows are kept out and the fail-closed
 *   refusal stays on, so sign-up's and sign-in's "the list is not set" can be seen (J-identity-01 #9, J-identity-22 #1).
 * - `rows`: the TEST copy of Hyperliquid's restricted list, the unsigned config rows (`SANCTIONED_LIST_ROWS`, read on a
 *   dev stack only) (J-identity-22 #2).
 * - `only`: the caller's own list alone, without the unsigned rows a dev stack otherwise adds to it, as a list
 *   was before a row was added (J-identity-22 #2).
 */
function screeningSwitch(env) {
  const mode = process.env.LOCAL_STACK_IDENTITY_SCREENING;
  if (mode === 'only') return { ...env, INTAFACED_UNSIGNED_SANCTIONS_ROWS: 'off' };
  if (mode !== 'unset' && mode !== 'rows') return env;
  const out = { ...env };
  delete out.INTAFACED_SANCTIONS_REGIONS;
  delete out.INTAFACED_SANCTIONS_LIST_SOURCE;
  if (mode === 'unset') return { ...out, INTAFACED_UNSIGNED_SANCTIONS_ROWS: 'off', INTAFACED_SCREENING_FAIL_CLOSED: 'on' };
  delete out.INTAFACED_UNSIGNED_SANCTIONS_ROWS;
  return out;
}

const service = ({ c, secrets, dbUrl, urlOf, PORTS, STATE, CUSTOMER_LOCALHOST_ORIGIN, PUBLIC_ORIGIN, vendorKeys, identityFounderEnv }) => ({
  name: 'identity',
  env: () => ({
    ...c('svc-identity', PORTS.identity),
    DATABASE_URL: dbUrl('svc_identity', secrets),
    LEDGER_URL: urlOf('ledger'),
    // `LOCAL_STACK_IDENTITY_REGISTRATION=closed` on a start or restart publishes sign-up as closed, so its refusal can be
    // seen too (J-identity-01 #1).
    REGISTRATION_OPEN: process.env.LOCAL_STACK_IDENTITY_REGISTRATION === 'closed' ? 'false' : 'true',
    // `LOCAL_STACK_IDENTITY_INVITED=<email,...>` on a start or restart is the invited list a closed sign-up opens to, as a
    // founder sets it on a host for an invite-only beta (J-identity-01 #1; docs/runbooks/beta-founders.md).
    ...(process.env.LOCAL_STACK_IDENTITY_INVITED ? { REGISTRATION_EMAIL_ALLOWLIST: process.env.LOCAL_STACK_IDENTITY_INVITED } : {}),
    // LOCAL TEST ONLY: passkeys on. Relying-party ID must be a hostname, so use localhost and open
    // http://localhost:3210 for passkeys; on a stack opened on a public https name (LOCAL_STACK_PUBLIC_ORIGIN, the
    // hosted beta), that name instead. Not the production relying party.
    WEBAUTHN_ENABLED: 'true',
    WEBAUTHN_RP_ID: PUBLIC_ORIGIN ? new URL(PUBLIC_ORIGIN).hostname : 'localhost',
    WEBAUTHN_RP_NAME: 'INTAFACED (LOCAL TEST)',
    WEBAUTHN_ORIGIN: PUBLIC_ORIGIN ?? CUSTOMER_LOCALHOST_ORIGIN,
    // The owner's wallet provider (J-wallet-22), only with `LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET=turnkey` on a start, and
    // only from the box's sealed keys file (vendorKeys): svc-protocol then asks svc-identity for each person's wallet.
    ...(process.env.LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET === 'turnkey'
      ? vendorKeys(
          ['TURNKEY_ORGANIZATION_ID', 'TURNKEY_API_PUBLIC_KEY', 'TURNKEY_API_PRIVATE_KEY'],
          undefined,
          'LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET=turnkey',
        )
      : {}),
    // With the owner's provider on, an account whose email starts with `LOCAL_STACK_EMBEDDED_WALLET_WALKERS` (the
    // automated walkers' sign-up prefix) gets its new wallet at the TEST provider; `LOCAL_STACK_EMBEDDED_WALLET_OWNER_WALK`
    // names the one walker account opted in to the owner's provider (#11567).
    ...(process.env.LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET === 'turnkey' && process.env.LOCAL_STACK_EMBEDDED_WALLET_WALKERS
      ? {
          IDENTITY_EMBEDDED_WALLET_WALKERS: `TEST:${process.env.LOCAL_STACK_EMBEDDED_WALLET_WALKERS}`,
          ...(process.env.LOCAL_STACK_EMBEDDED_WALLET_OWNER_WALK
            ? { IDENTITY_EMBEDDED_WALLET_OWNER_WALK: `TEST:${process.env.LOCAL_STACK_EMBEDDED_WALLET_OWNER_WALK}` }
            : {}),
        }
      : {}),
    IDENTITY_TRADE_ADMISSION_SECRET: secrets.tradeAdmission,
    IDENTITY_PAY_ADMISSION_SECRET: secrets.payAdmission,
    // Owner pay-scope grant. Identity asks pay at login. Unset leaves sessions without pay:*.
    PAY_URL: urlOf('pay'),
    // Edge reads each caller's current account authority with this key; without it
    // Edge refuses every signed-in token as 'invalid' and forwards anonymously.
    IDENTITY_EDGE_AUTHORITY_SECRET: secrets.edgeAuthority,
    // svc-ws's own read key for the private stream's current-authority lease; identity refuses it when it equals the edge's.
    IDENTITY_WS_AUTHORITY_SECRET: secrets.wsAuthority,
    // LOCAL TEST ONLY (Nitro, option B, 2026-10-13). Required, no default, owner-unpublished: how long a
    // two-person action approval lives. 600 s is a local test value, not an owner decision. The labelled
    // local test operators (tooling/scripts/local-test-gates.mjs) use it to open markets and verify
    // test accounts; "LOCAL TEST — not a real approval".
    IDENTITY_ACTION_APPROVAL_TTL_SECONDS: '600',
    IDENTITY_ACTION_APPROVAL_POLICIES: testValue('IDENTITY_ACTION_APPROVAL_POLICIES'),
    // LOCAL TEST life of a staff invite's first-connection link (J-ops-console-09 #2), labelled TEST in the same profile,
    // never an owner decision. Blank refuses every invite (identity.staff_invite_ttl_unset).
    IDENTITY_STAFF_INVITE_TTL_SECONDS: testValue('IDENTITY_STAFF_INVITE_TTL_SECONDS'),
    // LOCAL TEST ONLY. The identity service refuses email confirmation until a mail
    // transport, a lifetime, and a rate budget are published. local-outbox is refused
    // at boot unless APP_ENV is exactly dev or test. These numbers are for this stack,
    // not an owner decision. The confirm link is written to the outbox file, labelled
    // LOCAL-TEST, and the merchant populate step reads it back through auth.confirmEmail.
    // `LOCAL_STACK_IDENTITY_MAIL=off` on a start or restart leaves the transport out, as a build with no mail provider
    // runs, so the sign-up page's "email is switched off" notice can be seen (J-identity-01 #4).
    ...(process.env.LOCAL_STACK_IDENTITY_MAIL === 'off'
      ? {}
      : { IDENTITY_MAIL_TRANSPORT: 'local-outbox', IDENTITY_LOCAL_MAIL_OUTBOX: path.join(STATE, 'email-outbox.log') }),
    // LOCAL TEST ONLY: texted codes (a phone to sign in with, J-identity-02 #1) go to a LOCAL-TEST outbox file beside the
    // mail one, never to a phone; refused at boot outside APP_ENV dev or test. No SMS provider is connected.
    // `LOCAL_STACK_IDENTITY_SMS=off` on a start or restart leaves the text transport out, as a build with no SMS provider
    // runs, so Security's "texted codes need a provider" notice can be seen (J-identity-01 #7).
    ...(process.env.LOCAL_STACK_IDENTITY_SMS === 'off'
      ? {}
      : { IDENTITY_SMS_TRANSPORT: 'local-outbox', IDENTITY_LOCAL_SMS_OUTBOX: path.join(STATE, 'sms-outbox.log') }),
    IDENTITY_EMAIL_CONFIRM_TTL_SECONDS: '600',
    IDENTITY_EMAIL_CONFIRM_RATE_MAX: '5',
    IDENTITY_EMAIL_CONFIRM_RATE_WINDOW_SECONDS: '3600',
    IDENTITY_EMAIL_CONFIRM_SOURCE_RATE_MAX: testValue('IDENTITY_EMAIL_CONFIRM_SOURCE_RATE_MAX'),
    // LOCAL TEST ONLY, not owner decisions: another confirmation mail after 10 s (short, so a journey can see the early
    // refusal and still send five in an hour), and five wrong codes inside the hour hold the codes (J-identity-01 #7).
    IDENTITY_EMAIL_CONFIRM_RESEND_SECONDS: '10',
    // The TEST age door (packages/service-kit test-age.ts): a journey makes one person's confirmation requests older, so
    // the interval between two mails passes without being waited out (J-identity-01 #6 #7b). svc-identity refuses to
    // start with it outside APP_ENV dev/test or under NODE_ENV=production.
    TEST_AGE_DOOR: 'on',
    IDENTITY_EMAIL_CONFIRM_CODE_MAX_ATTEMPTS: '5',
    // LOCAL TEST ONLY. Sign-up refuses until the owner publishes its numbers (I-signin-sessions-18,
    // I-kyc-compliance-06). These are for this stack, not owner decisions: a code lives 10 minutes, five wrong
    // codes lock it, a new code after 30 seconds, ten sign-ups per address an hour. AQ is closed so the
    // journey can show the per-country switch refusing; it says nothing about any real country.
    IDENTITY_FLOW_SUBJECT_KEY: secrets.identityFlowSubject,
    IDENTITY_SIGNUP_MIN_AGE_YEARS: '18',
    IDENTITY_SIGNUP_CODE_TTL_SECONDS: '600',
    IDENTITY_SIGNUP_CODE_MAX_ATTEMPTS: '5',
    IDENTITY_SIGNUP_RESEND_SECONDS: '30',
    IDENTITY_SIGNUP_REQUEST_MAX: '10',
    IDENTITY_SIGNUP_REQUEST_WINDOW_SECONDS: '3600',
    IDENTITY_SIGNUP_SOURCE_REQUEST_MAX: testValue('IDENTITY_SIGNUP_SOURCE_REQUEST_MAX'),
    IDENTITY_SIGNUP_CLOSED_COUNTRIES: 'AQ',
    // Sign-in by a mailed code (J-identity-02 #3): TEST values from the profile file, not owner decisions.
    IDENTITY_LOGIN_CODE_TTL_SECONDS: testValue('IDENTITY_LOGIN_CODE_TTL_SECONDS'),
    IDENTITY_LOGIN_CODE_MAX_ATTEMPTS: testValue('IDENTITY_LOGIN_CODE_MAX_ATTEMPTS'),
    IDENTITY_LOGIN_CODE_RESEND_SECONDS: testValue('IDENTITY_LOGIN_CODE_RESEND_SECONDS'),
    IDENTITY_LOGIN_CODE_REQUEST_MAX: testValue('IDENTITY_LOGIN_CODE_REQUEST_MAX'),
    IDENTITY_LOGIN_CODE_REQUEST_WINDOW_SECONDS: testValue('IDENTITY_LOGIN_CODE_REQUEST_WINDOW_SECONDS'),
    IDENTITY_LOGIN_CODE_SOURCE_REQUEST_MAX: testValue('IDENTITY_LOGIN_CODE_SOURCE_REQUEST_MAX'),
    // Handle change cap (J-pay-03 #2): a TEST value from the profile file, not an owner decision.
    IDENTITY_HANDLE_CHANGE_MAX: testValue('IDENTITY_HANDLE_CHANGE_MAX'),
    // Receive by email or phone (J-pay-03 #6): TEST values from the profile file, not owner decisions. No text sender is
    // built in, so adding a phone shows the "texts are switched off" notice on every stack.
    IDENTITY_RECEIVE_CONTACT_MAX: testValue('IDENTITY_RECEIVE_CONTACT_MAX'),
    IDENTITY_RECEIVE_CONTACT_CODE_TTL_SECONDS: testValue('IDENTITY_RECEIVE_CONTACT_CODE_TTL_SECONDS'),
    IDENTITY_RECEIVE_CONTACT_CODE_MAX_ATTEMPTS: testValue('IDENTITY_RECEIVE_CONTACT_CODE_MAX_ATTEMPTS'),
    // Password reset and username recovery (J-identity-03): TEST values from the profile file, not owner decisions.
    IDENTITY_PASSWORD_RESET_TTL_SECONDS: testValue('IDENTITY_PASSWORD_RESET_TTL_SECONDS'),
    // `LOCAL_STACK_IDENTITY_BREACH_LIST=off` on a start or restart leaves the breached-password list unset, as a build
    // without one runs, so the sign-up page's "the screening list is not set" can be seen (J-identity-01 #2).
    ...(process.env.LOCAL_STACK_IDENTITY_BREACH_LIST === 'off'
      ? {}
      : { IDENTITY_BREACHED_PASSWORDS_FILE: testValue('IDENTITY_BREACHED_PASSWORDS_FILE') }),
    IDENTITY_PASSWORD_RESET_MAX_ATTEMPTS: testValue('IDENTITY_PASSWORD_RESET_MAX_ATTEMPTS'),
    IDENTITY_PASSWORD_RESET_REQUEST_MAX: testValue('IDENTITY_PASSWORD_RESET_REQUEST_MAX'),
    IDENTITY_PASSWORD_RESET_REQUEST_WINDOW_SECONDS: testValue('IDENTITY_PASSWORD_RESET_REQUEST_WINDOW_SECONDS'),
    IDENTITY_PASSWORD_RESET_SOURCE_REQUEST_MAX: testValue('IDENTITY_PASSWORD_RESET_SOURCE_REQUEST_MAX'),
    IDENTITY_NEW_DEVICE_CHECK: testValue('IDENTITY_NEW_DEVICE_CHECK'),
    IDENTITY_NEW_DEVICE_TTL_SECONDS: testValue('IDENTITY_NEW_DEVICE_TTL_SECONDS'),
    IDENTITY_NEW_DEVICE_MAX_ATTEMPTS: testValue('IDENTITY_NEW_DEVICE_MAX_ATTEMPTS'),
    // `LOCAL_STACK_IDENTITY_MFA_RESET_WAIT=off` on a start or restart leaves the reset's waiting time blank, as production is
    // until the owner sets it, so its refusal pointing to Support can be seen (J-identity-05 #2).
    ...(process.env.LOCAL_STACK_IDENTITY_MFA_RESET_WAIT === 'off'
      ? {}
      : { IDENTITY_MFA_RESET_WAIT_SECONDS: testValue('IDENTITY_MFA_RESET_WAIT_SECONDS') }),
    IDENTITY_SELF_FREEZE_LIFT_WAIT_SECONDS: testValue('IDENTITY_SELF_FREEZE_LIFT_WAIT_SECONDS'),
    // LOCAL TEST: a trade-ops operator may restrict one account's trading with a second person's approval (J-identity-08 #7).
    // Off by default, where identity keeps refusing the change with operator.denied.
    IDENTITY_TRADING_RESTRICT_REQUIRES_APPROVAL: testValue('IDENTITY_TRADING_RESTRICT_REQUIRES_APPROVAL'),
    IDENTITY_KYC_REQUIREMENTS_BY_LEVEL: testValue('IDENTITY_KYC_REQUIREMENTS_BY_LEVEL'),
    IDENTITY_KYC_REVIEW_HOURS_BY_LEVEL: testValue('IDENTITY_KYC_REVIEW_HOURS_BY_LEVEL'),
    IDENTITY_KYC_REJECT_REASONS: testValue('IDENTITY_KYC_REJECT_REASONS'),
    // `LOCAL_STACK_IDENTITY_KYC_CAPABILITIES=unset` on a start or restart leaves the level-to-capability mapping blank, as a
    // build is before the owner publishes one, so an approval granting nothing can be seen (J-identity-20 #6).
    ...(process.env.LOCAL_STACK_IDENTITY_KYC_CAPABILITIES === 'unset'
      ? {}
      : { IDENTITY_KYC_CAPABILITIES_BY_LEVEL: testValue('IDENTITY_KYC_CAPABILITIES_BY_LEVEL') }),
    IDENTITY_KYC_CAPABILITY_REASONS: testValue('IDENTITY_KYC_CAPABILITY_REASONS'),
    IDENTITY_TRADING_RESTRICTION_REASONS: testValue('IDENTITY_TRADING_RESTRICTION_REASONS'),
    IDENTITY_APPEAL_WINDOW_DAYS: testValue('IDENTITY_APPEAL_WINDOW_DAYS'),
    IDENTITY_APPEAL_DECISION_REASONS: testValue('IDENTITY_APPEAL_DECISION_REASONS'),
    IDENTITY_KYC_DOCUMENT_TYPES_BY_COUNTRY: testValue('IDENTITY_KYC_DOCUMENT_TYPES_BY_COUNTRY'),
    IDENTITY_KYC_UPLOAD_MAX_BYTES: testValue('IDENTITY_KYC_UPLOAD_MAX_BYTES'),
    IDENTITY_KYC_UPLOAD_TYPES: testValue('IDENTITY_KYC_UPLOAD_TYPES'),
    // `LOCAL_STACK_IDENTITY_POA_RULE=off` on a start or restart leaves the recency rule blank, so its refusal can be seen
    // too (J-identity-08 #5).
    ...(process.env.LOCAL_STACK_IDENTITY_POA_RULE === 'off'
      ? {}
      : { IDENTITY_KYC_POA_MAX_AGE_DAYS: testValue('IDENTITY_KYC_POA_MAX_AGE_DAYS') }),
    IDENTITY_KYC_POA_TYPES_BY_COUNTRY: testValue('IDENTITY_KYC_POA_TYPES_BY_COUNTRY'),
    // The trading checks' sanctions list of persons (J-cex-spot-01 #3): one labelled TEST person from the profile, never a
    // real name or an owner list. `LOCAL_STACK_IDENTITY_SANCTIONS_LIST=off` on a start or restart leaves it blank, as
    // production is until the owner sets one, so the check's kyc.screening_list_unset refusal can be seen.
    ...(process.env.LOCAL_STACK_IDENTITY_SANCTIONS_LIST === 'off'
      ? {}
      : { IDENTITY_SANCTIONS_PERSONS_LIST: testValue('IDENTITY_SANCTIONS_PERSONS_LIST') }),
    // `LOCAL_STACK_IDENTITY_MEMBERSHIP=test` on a start or restart publishes the one TEST membership tier above, so the
    // published tier can be seen (J-wallet-01 #6); without it the tiers are blank and Account says membership is not offered.
    ...(process.env.LOCAL_STACK_IDENTITY_MEMBERSHIP === 'test' ? { IDENTITY_MEMBERSHIP_TIERS: JSON.stringify(TEST_MEMBERSHIP_TIERS) } : {}),
    IDENTITY_KYC_HANDOFF_TTL_SECONDS: testValue('IDENTITY_KYC_HANDOFF_TTL_SECONDS'),
    // `LOCAL_STACK_IDENTITY_KYC_ATTEMPTS=off` on a start or restart leaves the attempt limit blank (all three), so the
    // page's "no limit is set" can be seen too (J-identity-08 #4).
    ...(process.env.LOCAL_STACK_IDENTITY_KYC_ATTEMPTS === 'off'
      ? {}
      : {
          IDENTITY_KYC_MAX_DENIALS: testValue('IDENTITY_KYC_MAX_DENIALS'),
          IDENTITY_KYC_DENIAL_WINDOW_HOURS: testValue('IDENTITY_KYC_DENIAL_WINDOW_HOURS'),
          IDENTITY_KYC_LOCKOUT_HOURS: testValue('IDENTITY_KYC_LOCKOUT_HOURS'),
        }),
    IDENTITY_SUPPORT_RECOVERY_LINK_TTL_SECONDS: testValue('IDENTITY_SUPPORT_RECOVERY_LINK_TTL_SECONDS'),
    // The owner's least number of step-up extras (J-bank-18 #4): a TEST value. `LOCAL_STACK_IDENTITY_EXTRA_CONTROLS_MIN=off`
    // on a restart leaves it blank, as production is, so setting extras refuses identity.extra_controls_unset.
    IDENTITY_EXTRA_CONTROLS_MIN:
      process.env.LOCAL_STACK_IDENTITY_EXTRA_CONTROLS_MIN === 'off' ? '' : testValue('IDENTITY_EXTRA_CONTROLS_MIN'),
    // LOCAL TEST ONLY, not an owner decision (W-withdraw-09): a security lock ends one day after its unlock is asked
    // for, so a journey can see the lock still holding with its end time.
    IDENTITY_SECURITY_LOCK_UNLOCK_WAIT_SECONDS: '86400',
    // Sealing key for operator second factors (TOTP). Generated per machine in secrets.json.
    IDENTITY_TOTP_SECRET_KEY: secrets.identityTotp,
    // LOCAL TEST ONLY: seals each API key's request-signing secret (secrets.json); a key that places orders signs
    // every request (DV-auth-01), so without it such a key is refused at creation.
    API_KEY_SIGNING_ENC_KEY: secrets.identityApiKeySigning,
    // The request-signing timestamp window (J-developer-04 #2, J-developer-02 #6): a TEST value, not an owner decision.
    // `LOCAL_STACK_IDENTITY_REQUEST_SIGN_WINDOW=off` on a start or restart leaves it blank, as production is until the
    // owner sets it, so a journey can see every signed request refused with auth.request_window_unset.
    IDENTITY_REQUEST_SIGN_WINDOW_SECONDS:
      process.env.LOCAL_STACK_IDENTITY_REQUEST_SIGN_WINDOW === 'off' ? '' : testValue('IDENTITY_REQUEST_SIGN_WINDOW_SECONDS'),
    // The stream-token lifetime (J-developer-09 #2): a TEST value, not an owner decision. `LOCAL_STACK_IDENTITY_STREAM_TOKEN_TTL=off`
    // on a start or restart leaves it blank, as production is until the owner sets it, so every mint refuses
    // identity.stream_token_ttl_unset.
    IDENTITY_STREAM_TOKEN_TTL_SECONDS:
      process.env.LOCAL_STACK_IDENTITY_STREAM_TOKEN_TTL === 'off' ? '' : testValue('IDENTITY_STREAM_TOKEN_TTL_SECONDS'),
    // LOCAL TEST ONLY: the KYC document vault's key, generated for this stack (secrets.json, mode 600). Without it the vault is
    // off and the founder console's document list and viewer refuse kyc_doc.unwired.
    IDENTITY_KYC_DOC_KEY: secrets.identityKycDoc,
    // LOCAL TEST ONLY: the pay QR signing key (PP-send-request-11), made on this machine (secrets.json) and labelled with the
    // `local-test:` marker, which identity refuses at boot unless APP_ENV is exactly dev or test. Not an owner key.
    // `LOCAL_STACK_IDENTITY_PAY_QR_KEY=off` on a start or restart leaves it blank, as production is until the owner sets
    // one, so a journey can see codes refused with identity.qr_key_unset.
    ...(process.env.LOCAL_STACK_IDENTITY_PAY_QR_KEY === 'off' ? {} : { IDENTITY_PAY_QR_KEY: `local-test:${secrets.identityPayQr}` }),
    // LOCAL TEST, not the lead's grant (which founder holds which scope is the lead's call for a real stack). The
    // operator reads the founder console makes: svc-bank's desks (admin:read), svc-p2p's
    // operator lists (admin:compliance), svc-market's vendor desk (market:ops), every svc-support operator door
    // (support:ops: the queue and request workspace at /support, help articles, help-centre and attachment settings,
    // contact channels and request forms), the support desk's read-only lookup of one customer's records in another
    // module (support:lookup: copy follows, bots and quotes on the trade desk), the notify desk's writes (admin:write: the status page and notices) and the
    // campaigns desk (campaigns:ops: build, ask, approve, go live). admin:write is platform wide: it also opens the other services' admin:write doors to a founder's
    // session here (svc-trade's insurance top-up among them), the same scope the local gates' operator tokens already
    // carry. Identity adds these only to a founder's own signed-in session with a second factor, never to an API key or a
    // sub-account. admin:treasury and every pay: scope stay off.
    IDENTITY_FOUNDER_SESSION_SCOPES: 'admin:read,admin:write,admin:compliance,market:ops,support:ops,support:lookup,campaigns:ops',
    // Sub-account cap: an explicit LOCAL TEST value, not an owner limit (the owner has not published one; blank
    // refuses every create with auth.sub_account_cap_unset). 10 live sub-accounts per account on this stack only.
    IDENTITY_MAX_SUB_ACCOUNTS: '10',
    // Watchlist and saved-screen caps (C-alerts-scan-05, -07): explicit LOCAL TEST values, not owner limits (the owner
    // has not published them; blank refuses every write that needs one). 10 named lists, 100 symbols per list, 10 screens.
    IDENTITY_WATCHLIST_LIST_CAP: '10',
    IDENTITY_WATCHLIST_SYMBOL_CAP: '100',
    IDENTITY_SAVED_SCREEN_CAP: '10',
    // Saved desk layout limits (C-workspace-02): explicit LOCAL TEST values, not owner limits (the owner has not
    // published them; blank refuses every write that needs one). 10 layouts, 20 deleted layouts kept for 7 days.
    IDENTITY_DESK_LAYOUT_CAP: '10',
    IDENTITY_DESK_LAYOUT_RESTORE_CAP: '20',
    IDENTITY_DESK_LAYOUT_RESTORE_DAYS: '7',
    // The closure checks a close runs first (customer closure and the console's staff close): svc-bank, svc-trade and
    // svc-p2p answer for their own open products and balances, signed with this stack's shared service secret.
    IDENTITY_CLOSURE_BANK_URL: urlOf('bank'),
    IDENTITY_CLOSURE_TRADE_URL: urlOf('trade'),
    IDENTITY_CLOSURE_P2P_URL: urlOf('p2p'),
    // API key cap per verification level: an explicit LOCAL TEST value, not an owner limit (blank refuses every key
    // create in the developer room with identity.key_cap_unset). Three live keys per account on this stack, so
    // J-developer-03 can show the fourth refused. `LOCAL_STACK_IDENTITY_KEY_CAP=off` on a start or restart leaves it
    // blank, so J-developer-03 #8 can see that refusal too.
    ...(process.env.LOCAL_STACK_IDENTITY_KEY_CAP === 'off'
      ? {}
      : { IDENTITY_API_KEYS_MAX_BY_TIER: 'none=3,basic=3,full=3,institutional=3' }),
    // Keys per sub-account (J-developer-15 #2): an explicit LOCAL TEST value, not an owner limit. Blank refuses every
    // sub-account key with identity.portfolio_key_cap_unset; `LOCAL_STACK_IDENTITY_PORTFOLIO_KEY_CAP=off` on a start or
    // restart leaves it blank so that refusal can be seen.
    ...(process.env.LOCAL_STACK_IDENTITY_PORTFOLIO_KEY_CAP === 'off' ? {} : { IDENTITY_PORTFOLIO_KEYS_MAX: '2' }),
    // Developer roles in an organisation (J-developer-15 #4): an explicit LOCAL TEST role set, not the owner's. Blank is
    // `roles not set`; `LOCAL_STACK_IDENTITY_DEVELOPER_ROLES=off` on a start or restart leaves it blank so that state can be seen.
    ...(process.env.LOCAL_STACK_IDENTITY_DEVELOPER_ROLES === 'off' ? {} : { IDENTITY_DEVELOPER_ROLES: 'keys_admin,keys_read' }),
    // LOCAL TEST named developer sandboxes (J-developer-02 #2, #3), labelled in the same profile, never an owner decision.
    // The code keeps no default: blank refuses a second sandbox with identity.sandbox_cap_unset, and
    // `LOCAL_STACK_IDENTITY_SANDBOX_CAP=off` on a start or restart leaves it blank so that refusal can be seen.
    ...(process.env.LOCAL_STACK_IDENTITY_SANDBOX_CAP === 'off'
      ? {}
      : { IDENTITY_SANDBOXES_MAX_BY_TIER: testValue('IDENTITY_SANDBOXES_MAX_BY_TIER') }),
    IDENTITY_SANDBOX_BASE_URL: testValue('IDENTITY_SANDBOX_BASE_URL'),
    // LOCAL TEST API rate tiers and grant ceiling (J-developer-06), labelled in the same profile, never an owner decision.
    // Blank refuses every key call at the edge (edge.limits_unset) and every limit request (identity.rate_limits_unset);
    // `LOCAL_STACK_IDENTITY_RATE_LIMITS=off` on a start or restart leaves it blank so those can be seen.
    ...(process.env.LOCAL_STACK_IDENTITY_RATE_LIMITS === 'off' ? {} : { IDENTITY_API_RATE_LIMITS: testValue('IDENTITY_API_RATE_LIMITS') }),
    // LOCAL TEST longest rotation overlap (J-developer-07 #1), labelled in the same profile, never an owner decision. Blank
    // refuses a rotation with an overlap above 0; `LOCAL_STACK_IDENTITY_KEY_ROTATE_OVERLAP_MAX=off` on a restart leaves it
    // blank so that refusal can be seen.
    ...(process.env.LOCAL_STACK_IDENTITY_KEY_ROTATE_OVERLAP_MAX === 'off'
      ? {}
      : { IDENTITY_API_KEY_ROTATE_OVERLAP_MAX_SECONDS: testValue('IDENTITY_API_KEY_ROTATE_OVERLAP_MAX_SECONDS') }),
    // LOCAL TEST idle period for API keys (J-developer-03 #9), labelled in the same profile, never an owner decision: the
    // key detail shows it; no dormant sweep is built, so it ends no key. Blank shows `not set`.
    IDENTITY_API_KEY_IDLE_EXPIRY_SECONDS: testValue('IDENTITY_API_KEY_IDLE_EXPIRY_SECONDS'),
    // LOCAL TEST idle sign-out and signed-in device limit (I-signin-sessions-06, J-identity-06 #4), labelled in the same
    // profile, never an owner decision. Off on a normal start, so every other journey signs in with no device limit;
    // `LOCAL_STACK_IDENTITY_SESSION_LIMITS=on` on a restart sets both for J-identity-06 #4, which restarts without it after.
    ...(process.env.LOCAL_STACK_IDENTITY_SESSION_LIMITS === 'on'
      ? { SESSION_IDLE_SECONDS: testValue('SESSION_IDLE_SECONDS'), SESSION_MAX_CONCURRENT: testValue('SESSION_MAX_CONCURRENT') }
      : {}),
    // LOCAL TEST account tiers (J-ops-console-04 #11), labelled TEST, never an owner decision: the owner has published no
    // tiers (blank refuses every move with identity.account_tiers_unset). TEST Premier leaves its monthly fee blank on
    // purpose, so the console shows a tier that cannot be assigned (identity.tier_terms_unset).
    // One copy: the labelled TEST value in tooling/profiles/test-owner-values/identity.json.
    IDENTITY_ACCOUNT_TIERS: testValue('IDENTITY_ACCOUNT_TIERS'),
    // LOCAL TEST limit override policy (J-ops-console-04 #12), labelled TEST in the same profile, never an owner decision:
    // blank refuses every override with identity.limit_ceiling_unset.
    IDENTITY_LIMIT_OVERRIDE_POLICY: testValue('IDENTITY_LIMIT_OVERRIDE_POLICY'),
    // LOCAL TEST staff roster (OWNER 44), labelled TEST in the same profile, never an owner decision: one TEST member per
    // role (support, compliance, risk, finance), so staff journeys sign in to the console as staff, not as a founder
    // (apps/customer/tests/real-app/staff.mjs). Identity reads it only with APP_ENV exactly dev or test and refuses boot with
    // it anywhere else; production keeps the blank roster and the founder-only console.
    IDENTITY_STAFF_TEST_ROSTER: testValue('IDENTITY_STAFF_TEST_ROSTER'),
    // LOCAL TEST referral attach window and code length (J-campaigns-05), labelled TEST in the same profile. Blank refuses
    // every link attach (referral.attach_window_unset) and every new code (referral.code_length_unset).
    // `LOCAL_STACK_IDENTITY_REFERRAL_WINDOW=off` on a start or restart leaves the attach window blank, so its refusal can
    // be seen too (J-campaigns-05 #5); a plain restart puts the TEST value back.
    ...(process.env.LOCAL_STACK_IDENTITY_REFERRAL_WINDOW === 'off'
      ? {}
      : { IDENTITY_REFERRAL_ATTACH_WINDOW_SECONDS: testValue('IDENTITY_REFERRAL_ATTACH_WINDOW_SECONDS') }),
    IDENTITY_REFERRAL_CODE_LENGTH: testValue('IDENTITY_REFERRAL_CODE_LENGTH'),
    // LOCAL TEST sign-in challenge (I-signin-sessions-30, J-identity-02 #2), labelled TEST in the same profile; the key is
    // this stack's own (secrets.json). `LOCAL_STACK_IDENTITY_SIGNIN_CHALLENGE_AFTER=<n>` on a start or restart sets the
    // failure count, so a journey can see the challenge; a plain restart puts the TEST value back.
    // `LOCAL_STACK_IDENTITY_SIGNIN_CHALLENGE_ROUND=<label>` beside it signs with a key derived from the stack's secret and
    // that label. Identity counts an address's failures under a hash keyed by it, so the journey starts from no failures
    // and its own 15-minute window, not one the run's earlier wrong passwords opened that could close mid-step (#7988).
    IDENTITY_SIGNIN_CHALLENGE_AFTER_FAILURES:
      process.env.LOCAL_STACK_IDENTITY_SIGNIN_CHALLENGE_AFTER || testValue('IDENTITY_SIGNIN_CHALLENGE_AFTER_FAILURES'),
    IDENTITY_SIGNIN_CHALLENGE_BITS: testValue('IDENTITY_SIGNIN_CHALLENGE_BITS'),
    IDENTITY_SIGNIN_CHALLENGE_TTL_SECONDS: testValue('IDENTITY_SIGNIN_CHALLENGE_TTL_SECONDS'),
    IDENTITY_SIGNIN_CHALLENGE_KEY:
      process.env.LOCAL_STACK_IDENTITY_SIGNIN_CHALLENGE_ROUND && secrets.identitySigninChallenge
        ? createHmac('sha256', secrets.identitySigninChallenge)
            .update(`local-test:signin-challenge-round:${process.env.LOCAL_STACK_IDENTITY_SIGNIN_CHALLENGE_ROUND}`)
            .digest('hex')
        : secrets.identitySigninChallenge,
    // LOCAL TEST one-tap share tags (RC-campaigns-06, J-campaigns-05 #2): the visit limit is labelled TEST in the same
    // profile; the signing key is derived from this stack's own sign-in challenge secret (secrets.json), so it is valid
    // nowhere else and needs no new secret name. `LOCAL_STACK_IDENTITY_SHARE_TAG_KEY=off` leaves it blank, as production is
    // until the owner sets it, so the share.key_unset refusal can be seen; a plain restart puts it back. With no such secret
    // (a caller that builds this env from a partial secrets object) the key stays blank too, never derived from nothing.
    ...(process.env.LOCAL_STACK_IDENTITY_SHARE_TAG_KEY === 'off' || !secrets.identitySigninChallenge
      ? {}
      : { IDENTITY_SHARE_TAG_KEY: createHmac('sha256', secrets.identitySigninChallenge).update('local-test:share-tag').digest('hex') }),
    IDENTITY_SHARE_TAG_HITS_PER_IP_MINUTE: testValue('IDENTITY_SHARE_TAG_HITS_PER_IP_MINUTE'),
    // LOCAL TEST referral lapse period and sweep cadence (J-campaigns-05 #7), same profile. Blank period refuses the sweep
    // (referral.lapse_period_unset); a blank cadence leaves the sweep timer off.
    IDENTITY_REFERRAL_LAPSE_PERIOD_SECONDS: testValue('IDENTITY_REFERRAL_LAPSE_PERIOD_SECONDS'),
    IDENTITY_REFERRAL_LAPSE_SWEEP_SECONDS: testValue('IDENTITY_REFERRAL_LAPSE_SWEEP_SECONDS'),
    // LOCAL TEST partner programme (J-campaigns-07), same profile: the qualified invitee count, the reapply wait and the
    // programme depth. `LOCAL_STACK_IDENTITY_PARTNER_ELIGIBILITY=off` on a start or restart leaves the count blank, so
    // partner.eligibility_unset can be seen (#1); `LOCAL_STACK_IDENTITY_PARTNER_DEPTH=off` leaves the depth blank, so the
    // sub-tree, accrual and payout refuse with affiliate.programme_depth_unset (#4). A plain restart puts both back.
    ...(process.env.LOCAL_STACK_IDENTITY_PARTNER_ELIGIBILITY === 'off'
      ? {}
      : { IDENTITY_PARTNER_MIN_QUALIFIED_INVITEES: testValue('IDENTITY_PARTNER_MIN_QUALIFIED_INVITEES') }),
    IDENTITY_PARTNER_REAPPLY_DAYS: testValue('IDENTITY_PARTNER_REAPPLY_DAYS'),
    ...(process.env.LOCAL_STACK_IDENTITY_PARTNER_DEPTH === 'off'
      ? {}
      : { IDENTITY_PARTNER_PROGRAMME_DEPTH: testValue('IDENTITY_PARTNER_PROGRAMME_DEPTH') }),
    // LOCAL TEST waitlist wave size (J-campaigns-20 #3), same profile. Blank refuses every release (drop.wave_unset):
    // `LOCAL_STACK_IDENTITY_WAVE_SIZE=off` on a restart leaves it blank, so #3 can see that; a plain restart puts it back.
    ...(process.env.LOCAL_STACK_IDENTITY_WAVE_SIZE === 'off'
      ? {}
      : { IDENTITY_WAITLIST_WAVE_SIZE: testValue('IDENTITY_WAITLIST_WAVE_SIZE') }),
    // LOCAL TEST founder pair only: local_test_founder_a / local_test_founder_b from
    // <state>/founders.json. Absent until that vault exists. Never the Docker vault.
    ...identityFounderEnv(),
  }),
});

export default (deps) => {
  const def = service(deps);
  return { ...def, env: () => screeningSwitch(def.env()) };
};
