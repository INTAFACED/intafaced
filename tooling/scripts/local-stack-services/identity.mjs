import { edgeRooms } from '../../beta/beta-rooms-list.mjs';
import { createHmac } from 'node:crypto';
import { loadProfile } from '../owner-settings.mjs';
import path from 'node:path';
import { confirmFounderEmails } from '../local-test-founders.mjs';
import { founderSignIn, makeContext } from '../local-test-gates.mjs';
import { publicWords } from '../public-words.mjs';
import { standInService } from '../stand-in-owner-provider.mjs';
import { OPEN_LEVEL, outerLogin, REMEMBERED, shortWayIn } from '../short-way-in.mjs';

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
        ctx ??= await makeContext({ log: () => {}, keepSignIns: true });
        return founderSignIn(ctx, f.key, { ...f });
      },
    });
  } catch (err) {
    say(
      `  founders: email addresses not confirmed, so a new browser in the console gets no mailed code: ${err instanceof Error ? err.message : err}`,
    );
  }
}

const KEYS_OF_WALLETS = ['TURNKEY_ORGANIZATION_ID', 'TURNKEY_API_PUBLIC_KEY', 'TURNKEY_API_PRIVATE_KEY'];
/**
 * Who makes the wallets that open with a passkey. With LOCAL_STACK_TEST_OWNER_PROVIDER that is a stand-in on this machine, never behind a public address.
 * With the owner's own one the wait for a mailed code stays blank, so nobody is offered one: how long it is, and that the provider then gets to know an address,
 * is the owner's decision.
 */
export function walletProvider({ PUBLIC_ORIGIN, vendorKeys }, env = process.env) {
  const wait = { IDENTITY_WALLET_RECOVERY_WAIT_SECONDS: testValue('IDENTITY_WALLET_RECOVERY_WAIT_SECONDS') };
  const standIn = env.LOCAL_STACK_TEST_OWNER_PROVIDER ?? '';
  if (env.LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET !== 'turnkey') return wait;
  if (!standIn) return vendorKeys(KEYS_OF_WALLETS, undefined, 'LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET=turnkey');
  if (PUBLIC_ORIGIN) throw new Error('LOCAL_STACK_TEST_OWNER_PROVIDER is for a stack without a public address.');
  const { organizationId, publicKey, privateKey } = standInService();
  return {
    ...wait,
    TURNKEY_ORGANIZATION_ID: organizationId,
    TURNKEY_API_PUBLIC_KEY: publicKey,
    TURNKEY_API_PRIVATE_KEY: privateKey,
    TURNKEY_TEST_URL: `TEST:${standIn}`,
  };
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
    ...(edgeRooms().PERSONAL_PAY_URL ? { IDENTITY_PAY_URL: edgeRooms().PERSONAL_PAY_URL } : {}),
    ...(edgeRooms().LAB_URL ? { IDENTITY_LAB_URL: edgeRooms().LAB_URL } : {}),
    DATABASE_URL: dbUrl('svc_identity', secrets),
    ...(process.env.LOCAL_STACK_IDENTITY_REFRESH_RECOVERY_SECONDS
      ? { REFRESH_RECOVERY_SECONDS: process.env.LOCAL_STACK_IDENTITY_REFRESH_RECOVERY_SECONDS }
      : {}),
    REGISTRATION_OPEN: process.env.LOCAL_STACK_IDENTITY_REGISTRATION === 'closed' ? 'false' : 'true',
    ...(process.env.LOCAL_STACK_IDENTITY_INVITED ? { REGISTRATION_EMAIL_ALLOWLIST: process.env.LOCAL_STACK_IDENTITY_INVITED } : {}),
    // External: a WebAuthn relying-party ID must be a hostname.
    WEBAUTHN_ENABLED: 'true',
    WEBAUTHN_RP_ID: PUBLIC_ORIGIN ? new URL(PUBLIC_ORIGIN).hostname : 'localhost',
    WEBAUTHN_RP_NAME: PUBLIC_ORIGIN ? 'INTAFACED' : 'INTAFACED (LOCAL TEST)',
    WEBAUTHN_ORIGIN: PUBLIC_ORIGIN ?? CUSTOMER_LOCALHOST_ORIGIN,
    ...walletProvider({ PUBLIC_ORIGIN, vendorKeys }),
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
    // What the rooms that send for a person hold (`moneyRooms` in tooling/beta/beta-rooms-list.mjs) also says whether that person froze their account.
    IDENTITY_FREEZE_READ_SECRET: secrets.moneyRooms,
    // And to payments between people alone, what an account they have to do with is called now.
    IDENTITY_OPEN_ACCOUNT_READ_SECRET: secrets.moneyRooms,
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
    ...(shortWayIn(PUBLIC_ORIGIN)
      ? { ...REMEMBERED, ...OPEN_LEVEL, INTAFACED_BETA_SHORTCUT_NEW_DEVICE: 'trusted', ...outerLogin(secrets) }
      : {}),
    IDENTITY_NEW_DEVICE_CHECK: testValue('IDENTITY_NEW_DEVICE_CHECK'),
    IDENTITY_NEW_DEVICE_TTL_SECONDS: testValue('IDENTITY_NEW_DEVICE_TTL_SECONDS'),
    IDENTITY_NEW_DEVICE_MAX_ATTEMPTS: testValue('IDENTITY_NEW_DEVICE_MAX_ATTEMPTS'),
    IDENTITY_CONTACT_CHANGE_TTL_SECONDS: testValue('IDENTITY_CONTACT_CHANGE_TTL_SECONDS'),
    IDENTITY_CONTACT_CHANGE_MAX_ATTEMPTS: testValue('IDENTITY_CONTACT_CHANGE_MAX_ATTEMPTS'),
    ...(process.env.LOCAL_STACK_IDENTITY_MFA_RESET_WAIT === 'off'
      ? {}
      : { IDENTITY_MFA_RESET_WAIT_SECONDS: testValue('IDENTITY_MFA_RESET_WAIT_SECONDS') }),
    IDENTITY_SELF_FREEZE_LIFT_WAIT_SECONDS: testValue('IDENTITY_SELF_FREEZE_LIFT_WAIT_SECONDS'),
    IDENTITY_TRADING_RESTRICT_REQUIRES_APPROVAL: testValue('IDENTITY_TRADING_RESTRICT_REQUIRES_APPROVAL'),
    IDENTITY_KYC_REQUIREMENTS_BY_LEVEL: testValue('IDENTITY_KYC_REQUIREMENTS_BY_LEVEL'),
    IDENTITY_KYC_REVIEW_HOURS_BY_LEVEL: testValue('IDENTITY_KYC_REVIEW_HOURS_BY_LEVEL'),
    IDENTITY_KYC_REJECT_REASONS: publicWords(PUBLIC_ORIGIN, testValue('IDENTITY_KYC_REJECT_REASONS')),
    IDENTITY_KYC_CAPABILITIES_BY_LEVEL: testValue('IDENTITY_KYC_CAPABILITIES_BY_LEVEL'),
    IDENTITY_KYC_CAPABILITY_REASONS: publicWords(PUBLIC_ORIGIN, testValue('IDENTITY_KYC_CAPABILITY_REASONS')),
    IDENTITY_TRADING_RESTRICTION_REASONS: publicWords(PUBLIC_ORIGIN, testValue('IDENTITY_TRADING_RESTRICTION_REASONS')),
    IDENTITY_APPEAL_WINDOW_DAYS: testValue('IDENTITY_APPEAL_WINDOW_DAYS'),
    IDENTITY_APPEAL_DECISION_REASONS: publicWords(PUBLIC_ORIGIN, testValue('IDENTITY_APPEAL_DECISION_REASONS')),
    IDENTITY_KYC_DOCUMENT_TYPES_BY_COUNTRY: publicWords(PUBLIC_ORIGIN, testValue('IDENTITY_KYC_DOCUMENT_TYPES_BY_COUNTRY')),
    IDENTITY_KYC_UPLOAD_MAX_BYTES: testValue('IDENTITY_KYC_UPLOAD_MAX_BYTES'),
    IDENTITY_KYC_UPLOAD_TYPES: testValue('IDENTITY_KYC_UPLOAD_TYPES'),
    IDENTITY_KYC_POA_MAX_AGE_DAYS: testValue('IDENTITY_KYC_POA_MAX_AGE_DAYS'),
    IDENTITY_KYC_POA_TYPES_BY_COUNTRY: publicWords(PUBLIC_ORIGIN, testValue('IDENTITY_KYC_POA_TYPES_BY_COUNTRY')),
    ...(process.env.LOCAL_STACK_IDENTITY_SANCTIONS_LIST === 'off'
      ? {}
      : { IDENTITY_SANCTIONS_PERSONS_LIST: testValue('IDENTITY_SANCTIONS_PERSONS_LIST') }),
    ...(process.env.LOCAL_STACK_IDENTITY_MEMBERSHIP === 'test' ? { IDENTITY_MEMBERSHIP_TIERS: JSON.stringify(TEST_MEMBERSHIP_TIERS) } : {}),
    IDENTITY_KYC_HANDOFF_TTL_SECONDS: testValue('IDENTITY_KYC_HANDOFF_TTL_SECONDS'),
    IDENTITY_KYC_MAX_DENIALS: testValue('IDENTITY_KYC_MAX_DENIALS'),
    IDENTITY_KYC_DENIAL_WINDOW_HOURS: testValue('IDENTITY_KYC_DENIAL_WINDOW_HOURS'),
    IDENTITY_KYC_LOCKOUT_HOURS: testValue('IDENTITY_KYC_LOCKOUT_HOURS'),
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
    IDENTITY_FOUNDER_SESSION_SCOPES:
      'admin:read,admin:write,admin:compliance,market:ops,support:ops,support:lookup,campaigns:ops,ledger:ops',
    IDENTITY_MAX_SUB_ACCOUNTS: '10',
    IDENTITY_WATCHLIST_LIST_CAP: '10',
    IDENTITY_WATCHLIST_SYMBOL_CAP: '100',
    IDENTITY_SAVED_SCREEN_CAP: '10',
    IDENTITY_CLOSURE_BANK_URL: urlOf('bank'),
    IDENTITY_CLOSURE_TRADE_URL: urlOf('trade'),
    IDENTITY_ACCOUNT_CLOSE_ENABLED: 'true',
    IDENTITY_ACCOUNT_CLOSE_COOLING_OFF_DAYS: testValue('IDENTITY_ACCOUNT_CLOSE_COOLING_OFF_DAYS'),
    ...(process.env.LOCAL_STACK_IDENTITY_KEY_CAP === 'off'
      ? {}
      : { IDENTITY_API_KEYS_MAX_BY_TIER: 'none=3,basic=3,full=3,institutional=3' }),
    IDENTITY_PORTFOLIO_KEYS_MAX: '2',
    IDENTITY_DEVELOPER_ROLES: 'keys_admin,keys_read',
    ...(process.env.LOCAL_STACK_IDENTITY_RATE_LIMITS === 'off' ? {} : { IDENTITY_API_RATE_LIMITS: testValue('IDENTITY_API_RATE_LIMITS') }),
    IDENTITY_API_KEY_ROTATE_OVERLAP_MAX_SECONDS: testValue('IDENTITY_API_KEY_ROTATE_OVERLAP_MAX_SECONDS'),
    IDENTITY_API_KEY_IDLE_EXPIRY_SECONDS: testValue('IDENTITY_API_KEY_IDLE_EXPIRY_SECONDS'),
    ...(process.env.LOCAL_STACK_IDENTITY_SESSION_LIMITS === 'on'
      ? { SESSION_IDLE_SECONDS: testValue('SESSION_IDLE_SECONDS'), SESSION_MAX_CONCURRENT: testValue('SESSION_MAX_CONCURRENT') }
      : {}),
    IDENTITY_ACCOUNT_TIERS: testValue('IDENTITY_ACCOUNT_TIERS'),
    IDENTITY_LIMIT_OVERRIDE_POLICY: testValue('IDENTITY_LIMIT_OVERRIDE_POLICY'),
    IDENTITY_STAFF_TEST_ROSTER: testValue('IDENTITY_STAFF_TEST_ROSTER'),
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
