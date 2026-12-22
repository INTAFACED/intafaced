import { createHmac } from 'node:crypto';
import { loadProfile } from '../owner-settings.mjs';
import path from 'node:path';
import { confirmFounderEmails } from '../local-test-founders.mjs';
import { founderTotp, makeContext } from '../local-test-gates.mjs';
import { LOCAL_TEST_DEVICE_KEY } from '../local-test-device.mjs';
import { publicWords } from '../public-words.mjs';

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

function testValue(name) {
  const entry = loadProfile().values[name];
  if (!entry) throw new Error(`${name} is missing from tooling/profiles/test-owner-values/identity.json.`);
  return entry.value;
}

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
    ...(process.env.LOCAL_STACK_IDENTITY_REFRESH_RECOVERY_SECONDS
      ? { REFRESH_RECOVERY_SECONDS: process.env.LOCAL_STACK_IDENTITY_REFRESH_RECOVERY_SECONDS }
      : {}),
    REGISTRATION_OPEN: process.env.LOCAL_STACK_IDENTITY_REGISTRATION === 'closed' ? 'false' : 'true',
    ...(process.env.LOCAL_STACK_NEXT_FRONT ? { IDENTITY_NEXT_FRONT_USER_IDS: process.env.LOCAL_STACK_NEXT_FRONT } : {}),
    ...(process.env.LOCAL_STACK_IDENTITY_INVITED ? { REGISTRATION_EMAIL_ALLOWLIST: process.env.LOCAL_STACK_IDENTITY_INVITED } : {}),
    // External: a WebAuthn relying-party ID must be a hostname.
    WEBAUTHN_ENABLED: 'true',
    WEBAUTHN_RP_ID: PUBLIC_ORIGIN ? new URL(PUBLIC_ORIGIN).hostname : 'localhost',
    WEBAUTHN_RP_NAME: PUBLIC_ORIGIN ? 'INTAFACED' : 'INTAFACED (LOCAL TEST)',
    WEBAUTHN_ORIGIN: PUBLIC_ORIGIN ?? CUSTOMER_LOCALHOST_ORIGIN,
    ...(process.env.LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET === 'turnkey'
      ? vendorKeys(
          ['TURNKEY_ORGANIZATION_ID', 'TURNKEY_API_PUBLIC_KEY', 'TURNKEY_API_PRIVATE_KEY'],
          undefined,
          'LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET=turnkey',
        )
      : {}),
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
    PAY_URL: urlOf('pay'),
    IDENTITY_EDGE_AUTHORITY_SECRET: secrets.edgeAuthority,
    IDENTITY_WS_AUTHORITY_SECRET: secrets.wsAuthority,
    IDENTITY_ACTION_APPROVAL_TTL_SECONDS: '600',
    IDENTITY_ACTION_APPROVAL_POLICIES: testValue('IDENTITY_ACTION_APPROVAL_POLICIES'),
    IDENTITY_STAFF_INVITE_TTL_SECONDS: testValue('IDENTITY_STAFF_INVITE_TTL_SECONDS'),
    ...(process.env.LOCAL_STACK_IDENTITY_MAIL === 'off'
      ? {}
      : { IDENTITY_MAIL_TRANSPORT: 'local-outbox', IDENTITY_LOCAL_MAIL_OUTBOX: path.join(STATE, 'email-outbox.log') }),
    ...(process.env.LOCAL_STACK_IDENTITY_SMS === 'off'
      ? {}
      : { IDENTITY_SMS_TRANSPORT: 'local-outbox', IDENTITY_LOCAL_SMS_OUTBOX: path.join(STATE, 'sms-outbox.log') }),
    IDENTITY_EMAIL_CONFIRM_TTL_SECONDS: '600',
    IDENTITY_EMAIL_CONFIRM_RATE_MAX: '5',
    IDENTITY_EMAIL_CONFIRM_RATE_WINDOW_SECONDS: '3600',
    IDENTITY_EMAIL_CONFIRM_SOURCE_RATE_MAX: testValue('IDENTITY_EMAIL_CONFIRM_SOURCE_RATE_MAX'),
    IDENTITY_EMAIL_CONFIRM_RESEND_SECONDS: '10',
    TEST_AGE_DOOR: 'on',
    IDENTITY_EMAIL_CONFIRM_CODE_MAX_ATTEMPTS: '5',
    IDENTITY_FLOW_SUBJECT_KEY: secrets.identityFlowSubject,
    IDENTITY_SIGNUP_MIN_AGE_YEARS: '18',
    IDENTITY_SIGNUP_CLOSED_COUNTRIES: 'AQ',
    IDENTITY_LOGIN_CODE_TTL_SECONDS: testValue('IDENTITY_LOGIN_CODE_TTL_SECONDS'),
    IDENTITY_LOGIN_CODE_MAX_ATTEMPTS: testValue('IDENTITY_LOGIN_CODE_MAX_ATTEMPTS'),
    IDENTITY_LOGIN_CODE_RESEND_SECONDS: testValue('IDENTITY_LOGIN_CODE_RESEND_SECONDS'),
    IDENTITY_LOGIN_CODE_REQUEST_MAX: testValue('IDENTITY_LOGIN_CODE_REQUEST_MAX'),
    IDENTITY_LOGIN_CODE_REQUEST_WINDOW_SECONDS: testValue('IDENTITY_LOGIN_CODE_REQUEST_WINDOW_SECONDS'),
    IDENTITY_LOGIN_CODE_SOURCE_REQUEST_MAX: testValue('IDENTITY_LOGIN_CODE_SOURCE_REQUEST_MAX'),
    IDENTITY_HANDLE_CHANGE_MAX: testValue('IDENTITY_HANDLE_CHANGE_MAX'),
    IDENTITY_RECEIVE_CONTACT_MAX: testValue('IDENTITY_RECEIVE_CONTACT_MAX'),
    IDENTITY_RECEIVE_CONTACT_CODE_TTL_SECONDS: testValue('IDENTITY_RECEIVE_CONTACT_CODE_TTL_SECONDS'),
    IDENTITY_RECEIVE_CONTACT_CODE_MAX_ATTEMPTS: testValue('IDENTITY_RECEIVE_CONTACT_CODE_MAX_ATTEMPTS'),
    IDENTITY_PASSWORD_RESET_TTL_SECONDS: testValue('IDENTITY_PASSWORD_RESET_TTL_SECONDS'),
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
    ...(process.env.LOCAL_STACK_IDENTITY_MFA_RESET_WAIT === 'off'
      ? {}
      : { IDENTITY_MFA_RESET_WAIT_SECONDS: testValue('IDENTITY_MFA_RESET_WAIT_SECONDS') }),
    IDENTITY_SELF_FREEZE_LIFT_WAIT_SECONDS: testValue('IDENTITY_SELF_FREEZE_LIFT_WAIT_SECONDS'),
    IDENTITY_TRADING_RESTRICT_REQUIRES_APPROVAL: testValue('IDENTITY_TRADING_RESTRICT_REQUIRES_APPROVAL'),
    IDENTITY_KYC_REQUIREMENTS_BY_LEVEL: testValue('IDENTITY_KYC_REQUIREMENTS_BY_LEVEL'),
    IDENTITY_KYC_REVIEW_HOURS_BY_LEVEL: testValue('IDENTITY_KYC_REVIEW_HOURS_BY_LEVEL'),
    IDENTITY_KYC_REJECT_REASONS: publicWords(PUBLIC_ORIGIN, testValue('IDENTITY_KYC_REJECT_REASONS')),
    ...(process.env.LOCAL_STACK_IDENTITY_KYC_CAPABILITIES === 'unset'
      ? {}
      : { IDENTITY_KYC_CAPABILITIES_BY_LEVEL: testValue('IDENTITY_KYC_CAPABILITIES_BY_LEVEL') }),
    IDENTITY_KYC_CAPABILITY_REASONS: publicWords(PUBLIC_ORIGIN, testValue('IDENTITY_KYC_CAPABILITY_REASONS')),
    IDENTITY_TRADING_RESTRICTION_REASONS: publicWords(PUBLIC_ORIGIN, testValue('IDENTITY_TRADING_RESTRICTION_REASONS')),
    IDENTITY_APPEAL_WINDOW_DAYS: testValue('IDENTITY_APPEAL_WINDOW_DAYS'),
    IDENTITY_APPEAL_DECISION_REASONS: publicWords(PUBLIC_ORIGIN, testValue('IDENTITY_APPEAL_DECISION_REASONS')),
    IDENTITY_KYC_DOCUMENT_TYPES_BY_COUNTRY: publicWords(PUBLIC_ORIGIN, testValue('IDENTITY_KYC_DOCUMENT_TYPES_BY_COUNTRY')),
    IDENTITY_KYC_UPLOAD_MAX_BYTES: testValue('IDENTITY_KYC_UPLOAD_MAX_BYTES'),
    IDENTITY_KYC_UPLOAD_TYPES: testValue('IDENTITY_KYC_UPLOAD_TYPES'),
    ...(process.env.LOCAL_STACK_IDENTITY_POA_RULE === 'off'
      ? {}
      : { IDENTITY_KYC_POA_MAX_AGE_DAYS: testValue('IDENTITY_KYC_POA_MAX_AGE_DAYS') }),
    IDENTITY_KYC_POA_TYPES_BY_COUNTRY: publicWords(PUBLIC_ORIGIN, testValue('IDENTITY_KYC_POA_TYPES_BY_COUNTRY')),
    ...(process.env.LOCAL_STACK_IDENTITY_SANCTIONS_LIST === 'off'
      ? {}
      : { IDENTITY_SANCTIONS_PERSONS_LIST: testValue('IDENTITY_SANCTIONS_PERSONS_LIST') }),
    ...(process.env.LOCAL_STACK_IDENTITY_MEMBERSHIP === 'test' ? { IDENTITY_MEMBERSHIP_TIERS: JSON.stringify(TEST_MEMBERSHIP_TIERS) } : {}),
    IDENTITY_KYC_HANDOFF_TTL_SECONDS: testValue('IDENTITY_KYC_HANDOFF_TTL_SECONDS'),
    ...(process.env.LOCAL_STACK_IDENTITY_KYC_ATTEMPTS === 'off'
      ? {}
      : {
          IDENTITY_KYC_MAX_DENIALS: testValue('IDENTITY_KYC_MAX_DENIALS'),
          IDENTITY_KYC_DENIAL_WINDOW_HOURS: testValue('IDENTITY_KYC_DENIAL_WINDOW_HOURS'),
          IDENTITY_KYC_LOCKOUT_HOURS: testValue('IDENTITY_KYC_LOCKOUT_HOURS'),
        }),
    IDENTITY_SUPPORT_RECOVERY_LINK_TTL_SECONDS: testValue('IDENTITY_SUPPORT_RECOVERY_LINK_TTL_SECONDS'),
    IDENTITY_EXTRA_CONTROLS_MIN:
      process.env.LOCAL_STACK_IDENTITY_EXTRA_CONTROLS_MIN === 'off' ? '' : testValue('IDENTITY_EXTRA_CONTROLS_MIN'),
    IDENTITY_SECURITY_LOCK_UNLOCK_WAIT_SECONDS: '86400',
    IDENTITY_TOTP_SECRET_KEY: secrets.identityTotp,
    API_KEY_SIGNING_ENC_KEY: secrets.identityApiKeySigning,
    IDENTITY_REQUEST_SIGN_WINDOW_SECONDS:
      process.env.LOCAL_STACK_IDENTITY_REQUEST_SIGN_WINDOW === 'off' ? '' : testValue('IDENTITY_REQUEST_SIGN_WINDOW_SECONDS'),
    IDENTITY_STREAM_TOKEN_TTL_SECONDS:
      process.env.LOCAL_STACK_IDENTITY_STREAM_TOKEN_TTL === 'off' ? '' : testValue('IDENTITY_STREAM_TOKEN_TTL_SECONDS'),
    IDENTITY_KYC_DOC_KEY: secrets.identityKycDoc,
    ...(process.env.LOCAL_STACK_IDENTITY_PAY_QR_KEY === 'off' ? {} : { IDENTITY_PAY_QR_KEY: `local-test:${secrets.identityPayQr}` }),
    IDENTITY_FOUNDER_SESSION_SCOPES: 'admin:read,admin:write,admin:compliance,market:ops,support:ops,support:lookup,campaigns:ops',
    IDENTITY_MAX_SUB_ACCOUNTS: '10',
    IDENTITY_WATCHLIST_LIST_CAP: '10',
    IDENTITY_WATCHLIST_SYMBOL_CAP: '100',
    IDENTITY_SAVED_SCREEN_CAP: '10',
    IDENTITY_DESK_LAYOUT_CAP: '10',
    IDENTITY_DESK_LAYOUT_RESTORE_CAP: '20',
    IDENTITY_DESK_LAYOUT_RESTORE_DAYS: '7',
    IDENTITY_CLOSURE_BANK_URL: urlOf('bank'),
    IDENTITY_CLOSURE_TRADE_URL: urlOf('trade'),
    IDENTITY_CLOSURE_P2P_URL: urlOf('p2p'),
    IDENTITY_CLOSURE_PAY_URL: urlOf('pay'),
    ...(process.env.LOCAL_STACK_IDENTITY_KEY_CAP === 'off'
      ? {}
      : { IDENTITY_API_KEYS_MAX_BY_TIER: 'none=3,basic=3,full=3,institutional=3' }),
    ...(process.env.LOCAL_STACK_IDENTITY_PORTFOLIO_KEY_CAP === 'off' ? {} : { IDENTITY_PORTFOLIO_KEYS_MAX: '2' }),
    ...(process.env.LOCAL_STACK_IDENTITY_DEVELOPER_ROLES === 'off' ? {} : { IDENTITY_DEVELOPER_ROLES: 'keys_admin,keys_read' }),
    ...(process.env.LOCAL_STACK_IDENTITY_SANDBOX_CAP === 'off'
      ? {}
      : { IDENTITY_SANDBOXES_MAX_BY_TIER: testValue('IDENTITY_SANDBOXES_MAX_BY_TIER') }),
    IDENTITY_SANDBOX_BASE_URL: testValue('IDENTITY_SANDBOX_BASE_URL'),
    ...(process.env.LOCAL_STACK_IDENTITY_RATE_LIMITS === 'off' ? {} : { IDENTITY_API_RATE_LIMITS: testValue('IDENTITY_API_RATE_LIMITS') }),
    ...(process.env.LOCAL_STACK_IDENTITY_KEY_ROTATE_OVERLAP_MAX === 'off'
      ? {}
      : { IDENTITY_API_KEY_ROTATE_OVERLAP_MAX_SECONDS: testValue('IDENTITY_API_KEY_ROTATE_OVERLAP_MAX_SECONDS') }),
    IDENTITY_API_KEY_IDLE_EXPIRY_SECONDS: testValue('IDENTITY_API_KEY_IDLE_EXPIRY_SECONDS'),
    ...(process.env.LOCAL_STACK_IDENTITY_SESSION_LIMITS === 'on'
      ? { SESSION_IDLE_SECONDS: testValue('SESSION_IDLE_SECONDS'), SESSION_MAX_CONCURRENT: testValue('SESSION_MAX_CONCURRENT') }
      : {}),
    IDENTITY_ACCOUNT_TIERS: testValue('IDENTITY_ACCOUNT_TIERS'),
    IDENTITY_LIMIT_OVERRIDE_POLICY: testValue('IDENTITY_LIMIT_OVERRIDE_POLICY'),
    IDENTITY_STAFF_TEST_ROSTER: testValue('IDENTITY_STAFF_TEST_ROSTER'),
    ...(process.env.LOCAL_STACK_IDENTITY_REFERRAL_WINDOW === 'off'
      ? {}
      : { IDENTITY_REFERRAL_ATTACH_WINDOW_SECONDS: testValue('IDENTITY_REFERRAL_ATTACH_WINDOW_SECONDS') }),
    IDENTITY_REFERRAL_CODE_LENGTH: testValue('IDENTITY_REFERRAL_CODE_LENGTH'),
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
    ...(process.env.LOCAL_STACK_IDENTITY_SHARE_TAG_KEY === 'off' || !secrets.identitySigninChallenge
      ? {}
      : { IDENTITY_SHARE_TAG_KEY: createHmac('sha256', secrets.identitySigninChallenge).update('local-test:share-tag').digest('hex') }),
    IDENTITY_SHARE_TAG_HITS_PER_IP_MINUTE: testValue('IDENTITY_SHARE_TAG_HITS_PER_IP_MINUTE'),
    IDENTITY_REFERRAL_LAPSE_PERIOD_SECONDS: testValue('IDENTITY_REFERRAL_LAPSE_PERIOD_SECONDS'),
    IDENTITY_REFERRAL_LAPSE_SWEEP_SECONDS: testValue('IDENTITY_REFERRAL_LAPSE_SWEEP_SECONDS'),
    ...(process.env.LOCAL_STACK_IDENTITY_PARTNER_ELIGIBILITY === 'off'
      ? {}
      : { IDENTITY_PARTNER_MIN_QUALIFIED_INVITEES: testValue('IDENTITY_PARTNER_MIN_QUALIFIED_INVITEES') }),
    IDENTITY_PARTNER_REAPPLY_DAYS: testValue('IDENTITY_PARTNER_REAPPLY_DAYS'),
    ...(process.env.LOCAL_STACK_IDENTITY_PARTNER_DEPTH === 'off'
      ? {}
      : { IDENTITY_PARTNER_PROGRAMME_DEPTH: testValue('IDENTITY_PARTNER_PROGRAMME_DEPTH') }),
    ...(process.env.LOCAL_STACK_IDENTITY_WAVE_SIZE === 'off'
      ? {}
      : { IDENTITY_WAITLIST_WAVE_SIZE: testValue('IDENTITY_WAITLIST_WAVE_SIZE') }),
    ...identityFounderEnv(),
  }),
});

export default (deps) => {
  const def = service(deps);
  return { ...def, env: () => screeningSwitch(def.env()) };
};
