import { z } from 'zod';
import { parseExtraControlsMin } from './account/safety.js';
import { authEnvSchema, edgeEnvSchema, internalServiceEnvSchema, loadEnv, s2sEnvSchema, serviceEnvSchema } from '@intafaced/config';
import { founderSessionScopesFromEnv } from '@intafaced/auth';
import { assertWebauthnPosture } from './webauthn-posture.js';
import { parseInviteExpiry, parseInviteHashes } from './auth/founder-enrolment.js';
import { parseRefreshRecoverySeconds } from './auth/refresh-cookie.js';
import { parseRegistrationAllowlist } from './registration-allowlist.js';
import { parseDisplayCurrencyList } from './preferences/account-display.js';
import { parseMembershipTiers } from './membership/membership-offer.js';
import { parseSelfFreezeLiftWait } from './auth/self-freeze-lift.js';
import { parseAppealWindowDays } from './account/appeals.js';
import { parseSecurityLockUnlockWait } from './auth/security-lock.js';
import { parseMfaResetWait } from './auth/mfa-reset.js';

const boolish = z
  .union([z.boolean(), z.string()])
  .default(true)
  .transform((v) => (typeof v === 'boolean' ? v : !['0', 'false', 'off', 'no'].includes(v.toLowerCase())));

const registrationOpen = z.preprocess((v) => {
  if (v === undefined || v === null) return undefined;
  if (typeof v === 'string' && v.trim() === '') return undefined;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    if (['1', 'true', 'on', 'yes'].includes(s)) return true;
    if (['0', 'false', 'off', 'no'].includes(s)) return false;
  }
  return v;
}, z.boolean().optional());

function founderInviteVar<T>(parse: (raw: string) => T | undefined) {
  return z
    .string()
    .optional()
    .transform((raw, ctx): string | undefined => {
      try {
        return parse(raw ?? '') === undefined ? undefined : (raw ?? '').trim();
      } catch (err) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: err instanceof Error ? err.message : 'invalid' });
        return z.NEVER;
      }
    });
}

const schema = serviceEnvSchema
  .merge(authEnvSchema)
  .merge(edgeEnvSchema)
  .merge(internalServiceEnvSchema)
  .merge(s2sEnvSchema)
  .merge(
    z.object({
      SERVICE_NAME: z.string().default('svc-identity'),
      HTTP_PORT: z.coerce.number().int().default(4002),
      REFRESH_REUSE_GRACE_SECONDS: z.coerce.number().int().min(0).max(120).default(10),
      REFRESH_RECOVERY_SECONDS: z
        .unknown()
        .optional()
        .transform((raw, ctx): number | undefined => {
          try {
            return parseRefreshRecoverySeconds(raw);
          } catch (err) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: err instanceof Error ? err.message : 'REFRESH_RECOVERY_SECONDS must be an integer',
            });
            return z.NEVER;
          }
        }),
      IDENTITY_FOUNDER_NITRO_USER_ID: z.string().optional(),
      IDENTITY_FOUNDER_PHANTOM_USER_ID: z.string().optional(),
      IDENTITY_FOUNDER_INVITE_HASHES: founderInviteVar(parseInviteHashes),
      IDENTITY_FOUNDER_INVITE_EXPIRES_AT: founderInviteVar(parseInviteExpiry),
      IDENTITY_TRADE_ADMISSION_SECRET: z.string().min(32).optional(),
      IDENTITY_PAY_ADMISSION_SECRET: z.string().min(32).optional(),
      IDENTITY_WS_AUTHORITY_SECRET: z.string().min(32).optional(),
      IDENTITY_EDGE_AUTHORITY_SECRET: z.string().min(32).optional(),
      /**
       * Registration open? §11 gates this behind the drop sequence.
       * Blank / unset → unpublished; register refuses (`identity.registration_open_unset`).
       * Never git-default true — that looks published. Owner-explicit true is allowed.
       * Malformed → fail boot.
       */
      REGISTRATION_OPEN: registrationOpen,
      REGISTRATION_EMAIL_ALLOWLIST: z
        .string()
        .optional()
        .transform((raw, ctx) => {
          try {
            return parseRegistrationAllowlist(raw ?? '');
          } catch (err) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: err instanceof Error ? err.message : 'REGISTRATION_EMAIL_ALLOWLIST is malformed',
            });
            return z.NEVER;
          }
        }),
      WEBAUTHN_RP_ID: z.string().min(1).default('localhost'),
      WEBAUTHN_RP_NAME: z.string().min(1).default('INTAFACED'),
      WEBAUTHN_ORIGIN: z.string().min(1).default('http://localhost:3000'),
      WEBAUTHN_ENABLED: boolish,
      /**
       * Owner-published affiliate commission accrual tiers (DIRECTION §8).
       * Blank / unset → unpublished; accrue refuses unless the request supplies
       * tiers. JSON shape: { "published": true, "tiers": [{ "hop": 0, "rate": "<decimal 0..1>" }] }.
       * Malformed → fail boot (parseAccrualTierLawJson throws). Never invent rates.
       */
      IDENTITY_AFFILIATE_ACCRUAL_TIERS_JSON: z.string().optional().default(''),
      IDENTITY_DMA_HIERARCHY_LAW_JSON: z.string().optional().default(''),
      IDENTITY_KYC_DOC_KEY: z.string().optional().default(''),
      IDENTITY_TOTP_SECRET_KEY: z.string().optional().default(''),
      /**
       * The owner's embedded-wallet provider's organisation and backend API key pair (P-256, hex), J-wallet-22
       * (src/embedded-wallet/turnkey.ts). All blank: `embeddedWallet.provision` refuses `wallet.embedded_provider_unset`.
       * Any one set: every one must be, well formed, or boot refuses, naming the setting, never its value. The key only
       * identifies INTAFACED's parent organisation and is never a member of a person's wallet. Secrets: never logged.
       */
      TURNKEY_ORGANIZATION_ID: z.string().max(64).optional(),
      TURNKEY_API_PUBLIC_KEY: z.string().max(200).optional(),
      TURNKEY_API_PRIVATE_KEY: z.string().max(200).optional(),
      IDENTITY_EMBEDDED_WALLET_WALKERS: z.string().max(80).optional(),
      IDENTITY_EMBEDDED_WALLET_OWNER_WALK: z.string().max(420).optional(),
      IDENTITY_AUTH_KEYS: z.string().optional().default(''),
      API_KEY_SIGNING_ENC_KEY: z.string().optional().default(''),
      /**
       * The owner's request-signing timestamp window, whole seconds from 1 to 3600 (DV-auth-01): how far a signed
       * request's time may be from the server's, either way. Blank = unset: every signed request refuses
       * `auth.request_window_unset` and the published policy shows the window as not set.
       */
      IDENTITY_REQUEST_SIGN_WINDOW_SECONDS: z.string().optional().default(''),
      /**
       * The owner's stream-token lifetime, whole seconds from 1 to 3600 (J-developer-09 #2): how long a token from
       * `POST /api/v1/stream/token` opens the private stream. Blank = unset: every mint refuses
       * `identity.stream_token_ttl_unset`.
       */
      IDENTITY_STREAM_TOKEN_TTL_SECONDS: z.string().optional().default(''),
      API_KEY_SIGNING_OPTIONAL: z.string().optional().default(''),
      /**
       * svc-ledger base URL for the ONE money path this service has: the
       * affiliate / IB commission fan-out (§0.6 — identity stores no balances).
       *
       * OPTIONAL AND UNDEFAULTED, unlike the sibling services that default to
       * `http://localhost:4001`. A default here would have svc-identity claim a
       * ledger connection in every deployment, including ones where affiliates
       * are off — and the payout path would then fail at post time against a
       * host that is not there, instead of refusing up front with
       * `affiliate.payout.ledger_unwired`. Unset is a legible state, not a gap.
       */
      LEDGER_URL: z.string().url().optional(),
      PAY_URL: z.string().url().optional(),
      PASSKEY_MAX_PER_ACCOUNT: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(100).optional()),
      IDENTITY_SUB_ACCOUNT_KINDS: z.preprocess(
        (v) =>
          typeof v === 'string'
            ? v
                .split(',')
                .map((k) => k.trim())
                .filter(Boolean)
            : undefined,
        z.array(z.enum(['managed', 'derivatives', 'spot'])).optional(),
      ),
      /**
       * Owner setting: which trading features each sub-account kind may have turned on. `kind:feature+feature`, kinds
       * separated by commas, e.g. `standard:spot+convert,managed:spot`. Features: spot, convert, futures, algo, copy.
       * NO DEFAULT. Blank, or any unknown kind or feature, offers nothing and `subAccounts.setFeatures` refuses
       * (`identity.sub_account_features_unset`). Futures stays refused until the main account's derivatives eligibility
       * can be read.
       */
      IDENTITY_SUB_ACCOUNT_FEATURES: z.string().optional(),
      /**
       * Owner-published API key cap per verification level (`basic=3,full=5`, levels none, basic, full, institutional).
       * Blank, or a level left out, refuses every key create in the developer room (`identity.key_cap_unset`).
       * Never git-default. Parsed at start by `parseApiKeyCapByTier`; a malformed value stops the service.
       */
      IDENTITY_API_KEYS_MAX_BY_TIER: z.string().optional(),
      /**
       * Owner-published cap on live keys bound to one sub-account (a portfolio-scoped key, DV-sub-accounts-01), a whole
       * number. Blank refuses every portfolio-scoped create (`identity.portfolio_key_cap_unset`). Never git-default.
       */
      IDENTITY_PORTFOLIO_KEYS_MAX: z.string().optional(),
      /**
       * Owner-published developer roles for organisations (DV-console-01), joined by commas (`keys_admin,keys_read`).
       * Blank is `roles not set`: no member has key authority and no role can be given (`identity.developer_roles_unset`).
       * Never git-default. Parsed at start by `parseDeveloperRoles`; a malformed value stops the service.
       */
      IDENTITY_DEVELOPER_ROLES: z.string().optional(),
      /**
       * Owner-published developer sandbox cap per verification level (`full=3`, levels none, basic, full, institutional).
       * Every account may hold one sandbox; blank, or a level left out, refuses a second (`identity.sandbox_cap_unset`).
       * Never git-default. Parsed at start by `parseSandboxCapByTier`; a malformed value stops the service.
       */
      IDENTITY_SANDBOXES_MAX_BY_TIER: z.string().optional(),
      IDENTITY_SANDBOX_BASE_URL: z.string().optional(),
      IDENTITY_API_KEY_IDLE_EXPIRY_SECONDS: z.string().optional(),
      /**
       * Owner setting: API rate tiers for keys and the most a reviewer may grant one key (DV-limits-01, J-developer-06).
       * JSON `{"tiers":[{"id":"base"|"sandbox","burst":n,"refillPerMinute":n}],"grantCeilingPerMinute":n|null}`. NO
       * DEFAULT. Blank: no tier is set, so the key exchange hands the edge no limit and the edge refuses every key call
       * (`edge.limits_unset`), the limits page shows the not-set banner and every limit request refuses
       * `identity.rate_limits_unset`. Parsed at start by `parseRatePolicy`; a value that does not parse stops the service.
       */
      IDENTITY_API_RATE_LIMITS: z.string().optional(),
      /**
       * Owner setting: the most seconds a sign-in may go without a refresh before its next refresh is refused
       * (`auth.session_idle`, I-signin-sessions-06). NO DEFAULT. Blank: no idle sign-out; a sign-in still ends at its
       * absolute lifetime. A person may choose a shorter one in Security. Parsed at start by `parseSessionLimits`.
       */
      SESSION_IDLE_SECONDS: z.string().optional(),
      /**
       * Owner setting: the most devices (sign-ins) one account may be signed in on at once; a sign-in beyond it ends the
       * oldest (I-signin-sessions-06). NO DEFAULT. Blank: no limit, and Security says so. Parsed by `parseSessionLimits`.
       */
      SESSION_MAX_CONCURRENT: z.string().optional(),
      /**
       * Owner setting: the longest a rotated key keeps working beside its replacement, in whole seconds (DV-keys-04,
       * J-developer-07 #1). NO DEFAULT. Blank: a rotation with an overlap above 0 refuses
       * `identity.key_rotate_overlap_unset`; an overlap of 0 still rotates. Parsed at start; anything but a whole number
       * above 0 stops the service.
       */
      IDENTITY_API_KEY_ROTATE_OVERLAP_MAX_SECONDS: z.string().optional(),
      /**
       * Owner setting: the account product tiers an operator may move an account onto (J-ops-console-04 #11). A JSON list of
       * `{ id, name, terms: { ratePercent, monthlyFee, feeAssetId, dailyLimit, clearingDays } }`, terms as decimal strings or
       * null. NO DEFAULT. Blank or invalid: `accountControls.tiers` answers `identity.account_tiers_unset` and every move
       * refuses. A tier with a null term cannot be assigned (`identity.tier_terms_unset`).
       */
      IDENTITY_ACCOUNT_TIERS: z.string().optional(),
      /**
       * Owner setting: whole days a closed, unarchived customer record stays without a change or a new session before identity
       * proposes it for archive (J-ops-console-04 #10). NO DEFAULT. Blank: no proposal is made and the console says the
       * period is not set. A proposal is only that: a person archives each one with a second approver. Parsed at start by
       * `parseDormancyDays`; malformed stops the service.
       */
      IDENTITY_DORMANCY_DAYS: z.string().optional(),
      /**
       * Owner setting (I-kyc-compliance-05): what each verification level asks for, a JSON object of level -> requirement
       * keys from `KYC_REQUIREMENT_KEYS` (`@intafaced/contracts/identity-kyc-levels`), for example
       * `{"basic":["legal_name","date_of_birth","id_document"]}`. NO DEFAULT. A level left out is unpublished and
       * /verification says none are published for it, never an empty list. Parsed at start by
       * `parseKycRequirementsByLevel`; an empty list, an unknown key or malformed JSON stops the service.
       */
      IDENTITY_KYC_REQUIREMENTS_BY_LEVEL: z.string().optional(),
      /**
       * Owner setting (I-kyc-compliance-05): the review time the owner states per verification level, `level=hours`
       * pairs, for example `basic=24,full=72` (whole hours, 1 to 8760). NO DEFAULT. A level left out has no stated review
       * time and /verification says so. Parsed at start by `parseKycReviewHoursByLevel`; malformed stops the service.
       */
      IDENTITY_KYC_REVIEW_HOURS_BY_LEVEL: z.string().optional(),
      /**
       * Owner setting (I-kyc-compliance-01): the reasons a verification can be rejected for, a JSON array of
       * `{"code","reason","guidance"}` (code lower case with underscores; reason up to 200 characters, what the customer
       * reads; guidance up to 500, what to do next). NO DEFAULT. Unset, every `kyc.reject` refuses
       * `kyc.reason_codes_unset`. Parsed at start by `parseKycRejectReasons`; a repeated code or a malformed entry stops
       * the service.
       */
      IDENTITY_KYC_REJECT_REASONS: z.string().optional(),
      /**
       * Owner setting (I-kyc-compliance-07): which capabilities each verification level grants, a JSON object of level
       * -> capabilities (`custody_crypto`, `custody_fiat`, `transfer_crypto`, `transfer_fiat`, `trade_crypto`). A level
       * grants its own and every lower level's. NO DEFAULT. Unset, an approval grants no capability and /verification
       * says so. Parsed at start by `parseKycCapabilitiesByLevel`; a capability mapped twice or a malformed entry stops
       * the service.
       */
      IDENTITY_KYC_CAPABILITIES_BY_LEVEL: z.string().optional(),
      /**
       * Owner setting (I-kyc-compliance-07): the reasons compliance may switch a capability off for, the same shape as
       * `IDENTITY_KYC_REJECT_REASONS` (`{"code","reason","guidance"}`). NO DEFAULT. Unset, every
       * `kyc.capabilities.set` refuses `kyc.reason_codes_unset`. Parsed at start; malformed stops the service.
       */
      IDENTITY_KYC_CAPABILITY_REASONS: z.string().optional(),
      /**
       * Owner setting (J-identity-08 #7): the reasons staff may restrict an account's trading for, the same shape as
       * `IDENTITY_KYC_REJECT_REASONS` (`{"code","reason","guidance"}`). NO DEFAULT. Unset, a trading restriction may carry
       * no code (the customer reads "No reason recorded") and one given refuses `restriction.reason_unlisted`. Parsed at
       * start; malformed stops the service.
       */
      IDENTITY_TRADING_RESTRICTION_REASONS: z.string().optional(),
      /**
       * Owner settings (I-account-lifecycle-12, J-identity-14 #3 and #4). How many whole days after a restriction starts
       * the person may appeal it, and the reasons compliance may decide an appeal with (the same shape as
       * `IDENTITY_KYC_REJECT_REASONS`). NO DEFAULT. An unset window closes appeals (`identity.appeal_window_unset`, and the
       * page says so); an unset reason list refuses every decision (`identity.appeal_reasons_unset`). Parsed at start;
       * malformed stops the service.
       */
      IDENTITY_APPEAL_WINDOW_DAYS: z
        .string()
        .optional()
        .transform((v, ctx) => {
          try {
            return parseAppealWindowDays(v);
          } catch (error) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: (error as Error).message });
            return z.NEVER;
          }
        }),
      IDENTITY_APPEAL_DECISION_REASONS: z.string().optional(),
      /**
       * Owner settings (I-kyc-compliance-08). The accepted ID types per country, as JSON
       * `{"<country>": [{"type", "label", "originalRequired"}]}`: a country not listed reads "not published". The ID
       * photo's caps, set together: the largest file in bytes (at most 760 KiB, so its base64 and the JSON around it fit one 1 MiB request body) and a comma list of content
       * types. NO DEFAULT: unset caps refuse every upload. Parsed at start; malformed stops the service.
       */
      IDENTITY_KYC_DOCUMENT_TYPES_BY_COUNTRY: z.string().optional(),
      IDENTITY_KYC_UPLOAD_MAX_BYTES: z.string().optional(),
      IDENTITY_KYC_UPLOAD_TYPES: z.string().optional(),
      /**
       * Owner setting (J-cex-spot-01 #3, OWNER 258 (4)), NO DEFAULT: the sanctions list of persons the trading checks
       * screen a legal name, date of birth and country against, as JSON `{"label", "entries": [{"legalName",
       * "dateOfBirth", "country"}]}`. Unset refuses every check `kyc.screening_list_unset` and clears nothing. A list
       * labelled TEST is refused outside APP_ENV dev or test. Parsed at start; malformed stops the service.
       */
      IDENTITY_SANCTIONS_PERSONS_LIST: z.string().optional(),
      IDENTITY_KYC_POA_MAX_AGE_DAYS: z.string().optional(),
      IDENTITY_KYC_POA_TYPES_BY_COUNTRY: z.string().optional(),
      /**
       * Owner settings (I-kyc-compliance-09), NO DEFAULT. How many seconds a phone hand-off link for the selfie lasts
       * (60 to 3600; unset refuses every hand-off `kyc.handoff_unset`), and the comma-separated actions that ask for a
       * liveness re-check (unset is none). Parsed at start; malformed stops the service.
       */
      IDENTITY_KYC_HANDOFF_TTL_SECONDS: z.string().optional(),
      IDENTITY_KYC_LIVENESS_RECHECK_FOR: z.string().optional(),
      /**
       * Owner settings (I-kyc-compliance-10), set together or not at all: how many rejected verification requests a
       * person may have inside `IDENTITY_KYC_DENIAL_WINDOW_HOURS`, and for how many hours after the last of them a new
       * request is refused `kyc.attempts_exhausted`. NO DEFAULT. All unset is no limit, and /verification says so.
       * Parsed at start by `parseKycAttemptLimit`; only some set, or malformed, stops the service.
       */
      IDENTITY_KYC_MAX_DENIALS: z.string().optional(),
      IDENTITY_KYC_DENIAL_WINDOW_HOURS: z.string().optional(),
      IDENTITY_KYC_LOCKOUT_HOURS: z.string().optional(),
      /**
       * Owner setting for account limit overrides (J-ops-console-04 #12): a JSON object
       * `{ "maxLifetimeHours": "<whole hours>", "ceilings": { "<rail>": { "<asset>": "<decimal>" } } }`. NO DEFAULT. Blank,
       * not JSON or invalid means unset: every override refuses `identity.limit_ceiling_unset` and the console says "not
       * set". An override above the ceiling for its rail and asset needs the other founder. Parsed by `parseLimitPolicy`.
       */
      IDENTITY_LIMIT_OVERRIDE_POLICY: z.string().optional(),
      /**
       * Owner settings for the self-hosted sign-in challenge (I-signin-sessions-30, J-identity-02 #2). NO DEFAULTS.
       * AFTER_FAILURES: failed password sign-ins from one address, inside the password lockout window, before its next
       * sign-in needs a solved challenge; blank means every sign-in needs one. BITS (1-24): the proof of work's leading
       * zero bits. TTL_SECONDS (10-3600): how long a challenge token is good. KEY (32+ characters, a secret): signs the
       * tokens and keys the address count. With BITS, TTL_SECONDS or KEY blank no challenge can be issued, so a sign-in
       * that needs one refuses `identity.challenge_unconfigured`. Parsed at start by `parseSignInChallengePolicy`.
       */
      IDENTITY_SIGNIN_CHALLENGE_AFTER_FAILURES: z.string().optional(),
      IDENTITY_SIGNIN_CHALLENGE_BITS: z.string().optional(),
      IDENTITY_SIGNIN_CHALLENGE_TTL_SECONDS: z.string().optional(),
      IDENTITY_SIGNIN_CHALLENGE_KEY: z.string().optional(),
      /**
       * Owner setting: how long after sign-up a person may still attach a referrer through a link, in whole seconds
       * (CM-referral-01, J-campaigns-05 #4-#5). NO DEFAULT. Blank refuses every link attach (`referral.attach_window_unset`);
       * past it, `referral.attach_window_closed`. Parsed at start by `parseAttachWindowSeconds`; malformed stops the service.
       */
      IDENTITY_REFERRAL_ATTACH_WINDOW_SECONDS: z.string().optional(),
      /**
       * The key that signs one-tap share tags (RC-campaigns-06, J-campaigns-05 #2), at least 32 characters. NO DEFAULT.
       * Blank refuses making or reading a tag (`share.key_unset`); the plain invitation link still works.
       */
      IDENTITY_SHARE_TAG_KEY: z.string().optional(),
      /**
       * Owner setting: how many share-tag visits one IP may make per minute (RC-campaigns-06). NO DEFAULT. Blank keeps the
       * public tag door shut (`share.rate_unset`). Parsed at start by `parseShareTagHitsPerIpMinute`.
       */
      IDENTITY_SHARE_TAG_HITS_PER_IP_MINUTE: z.string().optional(),
      /**
       * Owner setting: how many characters a short referral code has, 4 to 16 (CM-referral-01, J-campaigns-05 #1).
       * NO DEFAULT. Blank refuses making a code (`referral.code_length_unset`); the share link still works.
       */
      IDENTITY_REFERRAL_CODE_LENGTH: z.string().optional(),
      /**
       * Owner setting: how long a referral relationship lasts without a fee event (any, whether or not it earns commission) by the referred
       * person, in whole seconds (CM-referral-01 RF-4, J-campaigns-05 #7). NO DEFAULT. Blank: the lapse sweep refuses
       * (`referral.lapse_period_unset`) and does not run. Parsed at start by `parseLapsePeriodSeconds`.
       */
      IDENTITY_REFERRAL_LAPSE_PERIOD_SECONDS: z.string().optional(),
      /** Owner setting: how often the lapse sweep runs, in whole seconds. NO DEFAULT. Blank leaves the sweep timer off. */
      IDENTITY_REFERRAL_LAPSE_SWEEP_SECONDS: z.string().optional(),
      /**
       * Owner setting: how many qualified invitees (people introduced directly whose verification was approved) a person
       * needs to apply as an affiliate partner (CM-referral-05, J-campaigns-07 #1). NO DEFAULT. Blank refuses the eligibility
       * read and every application (`partner.eligibility_unset`), writing nothing. Parsed by `parsePartnerMinQualified`.
       */
      IDENTITY_PARTNER_MIN_QUALIFIED_INVITEES: z.string().optional(),
      /**
       * Owner setting: how many days after a rejection a person may apply again as a partner (J-campaigns-07 #3). NO
       * DEFAULT. Blank refuses a rejection (`partner.reapply_unset`), leaving the application open.
       */
      IDENTITY_PARTNER_REAPPLY_DAYS: z.string().optional(),
      /**
       * Owner setting: the partner programme depth, 1 to 5 levels of a sub-tree (RC-campaigns-07, J-campaigns-07 #4). NO
       * DEFAULT. Blank refuses every commission accrual, dry-run and payout and the partner sub-tree
       * (`affiliate.programme_depth_unset`). Parsed by `parseProgrammeDepth`; malformed stops the service.
       */
      IDENTITY_PARTNER_PROGRAMME_DEPTH: z.string().optional(),
      /**
       * Owner setting: how many waiting entries one waitlist wave releases (RC-campaigns-03, J-campaigns-20 #3). NO DEFAULT.
       * Blank refuses every release (`drop.wave_unset`) and releases nobody. Parsed at start by `parseWaveSize`.
       */
      IDENTITY_WAITLIST_WAVE_SIZE: z.string().optional(),
      IDENTITY_MAX_SUB_ACCOUNTS: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(10_000).optional()),
      /**
       * Owner-published watchlist caps (C-alerts-scan-05, -07): named lists per account, symbols per list, saved screens per
       * account. Blank / unset → unpublished; a write that needs the cap refuses (`identity.watchlist_*_cap_unset`). Never
       * a default: the stack sets labelled TEST values only.
       */
      IDENTITY_WATCHLIST_LIST_CAP: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(20).optional()),
      IDENTITY_WATCHLIST_SYMBOL_CAP: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(1000).optional()),
      IDENTITY_SAVED_SCREEN_CAP: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(50).optional()),
      IDENTITY_DESK_LAYOUT_CAP: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(100).optional()),
      IDENTITY_DESK_LAYOUT_RESTORE_CAP: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(200).optional()),
      IDENTITY_DESK_LAYOUT_RESTORE_DAYS: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(3650).optional()),
      /**
       * Signing key for pay QR codes and payment links (PP-send-request-11), at least 32 characters. Blank / unset →
       * not set up: issuing and resolving a code both refuse `identity.qr_key_unset`. A `local-test:` key is the local
       * stack's TEST key and is refused at boot unless APP_ENV is exactly dev or test (profile/pay-qr.ts).
       */
      IDENTITY_PAY_QR_KEY: z.string().optional().default(''),
      /**
       * Owner-published lifetime cap on handle changes per account (PP-send-request-03). Blank / unset → unpublished;
       * every handle change refuses (`identity.handle_change_cap_unset`). Never invent a default: the stack sets a
       * labelled TEST value only.
       */
      IDENTITY_HANDLE_CHANGE_MAX: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(100).optional()),
      /**
       * Receive by email or phone (PP-send-request-03): how many extra addresses an account may add (1 to 20), how long
       * the code sent to one works in seconds (up to a day), and how many wrong codes it takes (1 to 10). Blank / unset →
       * unpublished; adding refuses (`identity.receive_contact_unset`). Never invent a default: the stack sets labelled
       * TEST values only.
       */
      IDENTITY_RECEIVE_CONTACT_MAX: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(20).optional()),
      IDENTITY_RECEIVE_CONTACT_CODE_TTL_SECONDS: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(86_400).optional()),
      IDENTITY_RECEIVE_CONTACT_CODE_MAX_ATTEMPTS: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(10).optional()),
      /**
       * Owner-published lifetime of an OAuth authorisation code, in seconds. Blank / unset → unpublished; an
       * authorise decision and a code exchange refuse (`oauth.lifetime_unset`). Never git-default.
       */
      OAUTH_CODE_TTL_SECONDS: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(86_400).optional()),
      /**
       * Owner-published lifetime of an OAuth access token, in seconds. Blank / unset → unpublished; no token is
       * issued (`oauth.lifetime_unset`). Never git-default.
       */
      OAUTH_ACCESS_TOKEN_TTL_SECONDS: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(31_536_000).optional()),
      /**
       * Owner-published lifetime for an action-bound approval, in seconds.
       * Blank / unset → unpublished; propose refuses (`action_approval.ttl_unset`).
       * Never git-default 900 or 15 minutes.
       */
      IDENTITY_ACTION_APPROVAL_TTL_SECONDS: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(10_000_000).optional()),
      /**
       * Owner-published life of a staff invite's first-connection link, in seconds (J-ops-console-09 #2). NO DEFAULT:
       * blank / unset → inviting refuses `identity.staff_invite_ttl_unset`.
       */
      IDENTITY_STAFF_INVITE_TTL_SECONDS: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(60).max(2_592_000).optional()),
      /**
       * Owner setting (OPS-change-control-01 CR-1): the approval policy of each governed action type
       * (`POLICY_GOVERNED_ACTION_TYPES` in contracts), a JSON object keyed by action type:
       * `{"<type>": {"requiredApprovals", "approverAudience", "applier", "maxAgeSeconds"}}`. `requiredApprovals` counts
       * distinct approvers other than the requester (whole number, at least 1); `approverAudience` is founder, operator or
       * trade_ops; `applier` is the only service that may consume; `maxAgeSeconds` caps the approval lifetime. NO DEFAULT.
       * A missing, blank, zero, fractional or unreadable row refuses `action_approval.policy_unset` for that type at
       * propose, approve and consume. Never parsed at start: a bad row refuses its own type and stops nothing else.
       */
      IDENTITY_ACTION_APPROVAL_POLICIES: z.string().optional(),
      /**
       * Owner-published lifetime of a social sign-in flow, in seconds. Blank / unset →
       * unpublished; a start refuses (`identity.social_flow_ttl_unset`). Never git-default.
       */
      IDENTITY_SOCIAL_FLOW_TTL_SECONDS: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(3600).optional()),
      IDENTITY_MEMBERSHIP_TIERS: z
        .string()
        .optional()
        .transform((v, ctx) => {
          try {
            return parseMembershipTiers(v);
          } catch (error) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: (error as Error).message });
            return z.NEVER;
          }
        }),
      /**
       * W-security-accounts-03. Owner-set wait, in seconds, from a self-freeze to when the owner may lift it.
       * Blank / unset → the lift refuses (`identity.self_freeze_lift_wait_unset`). Zero is a published "no wait".
       */
      IDENTITY_SELF_FREEZE_LIFT_WAIT_SECONDS: z
        .string()
        .optional()
        .transform((v, ctx) => {
          try {
            return parseSelfFreezeLiftWait(v);
          } catch (error) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: (error as Error).message });
            return z.NEVER;
          }
        }),
      /**
       * I-signin-sessions-12. Owner-set wait, in seconds, from a confirmed locked-out second-factor reset to when the next
       * password sign-in may remove the authenticator app. NO DEFAULT: blank / unset → the reset refuses
       * (`identity.mfa_reset_unconfigured`) and the sign-in page points to Support. Zero is a published "no wait". A
       * change applies to later resets, never to one already waiting.
       */
      IDENTITY_MFA_RESET_WAIT_SECONDS: z
        .string()
        .optional()
        .transform((v, ctx) => {
          try {
            return parseMfaResetWait(v);
          } catch (error) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: (error as Error).message });
            return z.NEVER;
          }
        }),
      /**
       * I-signin-sessions-24. Owner-set lifetime, in seconds, of the one-time recovery link a Support case mails (1 to
       * 86400). NO DEFAULT: blank / unset → sending the link refuses (`identity.support_recovery_unconfigured`) before the
       * case's approval is spent. A change applies to links sent later, never to one already sent.
       */
      IDENTITY_SUPPORT_RECOVERY_LINK_TTL_SECONDS: z
        .string()
        .optional()
        .transform((v, ctx) => {
          if (v === undefined || v.trim() === '') return undefined;
          const n = /^\d+$/.test(v.trim()) ? Number(v.trim()) : NaN;
          if (!Number.isInteger(n) || n < 1 || n > 86_400) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: 'IDENTITY_SUPPORT_RECOVERY_LINK_TTL_SECONDS must be whole seconds from 1 to 86400',
            });
            return z.NEVER;
          }
          return n;
        }),
      /**
       * BK-safe-01 (J-bank-18 #4). The owner's least number of step-up extras a person must choose. NO DEFAULT: blank /
       * unset → setting extras refuses (`identity.extra_controls_unset`); reading and removing them still work. A whole
       * number 1 to 4, or the service stops.
       */
      IDENTITY_EXTRA_CONTROLS_MIN: z
        .string()
        .optional()
        .transform((v, ctx) => {
          try {
            return parseExtraControlsMin(v);
          } catch (error) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: (error as Error).message });
            return z.NEVER;
          }
        }),
      /**
       * W-withdraw-09. Owner-set wait, in seconds, from an unlock request to when the customer security lock ends. NO
       * DEFAULT: blank / unset → the unlock request refuses (`identity.security_lock_unlock_wait_unset`); locking still
       * works. Zero is a published "no wait". A change applies to later requests, never to one already made.
       */
      IDENTITY_SECURITY_LOCK_UNLOCK_WAIT_SECONDS: z
        .string()
        .optional()
        .transform((v, ctx) => {
          try {
            return parseSecurityLockUnlockWait(v);
          } catch (error) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: (error as Error).message });
            return z.NEVER;
          }
        }),
      IDENTITY_DISPLAY_CURRENCIES: z
        .string()
        .optional()
        .transform((v, ctx) => {
          try {
            return parseDisplayCurrencyList(v);
          } catch (error) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: (error as Error).message });
            return z.NEVER;
          }
        }),
      IDENTITY_PASSWORD_RESET_TTL_SECONDS: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(86_400).optional()),
      IDENTITY_PASSWORD_RESET_MAX_ATTEMPTS: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(5).optional()),
      IDENTITY_PASSWORD_RESET_REQUEST_MAX: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(1_000).optional()),
      IDENTITY_PASSWORD_RESET_REQUEST_WINDOW_SECONDS: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(86_400).optional()),
      IDENTITY_PASSWORD_RESET_SOURCE_REQUEST_MAX: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(10_000).optional()),
      IDENTITY_FLOW_SUBJECT_KEY: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.string().min(32).optional()),
      IDENTITY_RESET_NOTIFY_UNKNOWN: z.preprocess((v) => {
        if (v === undefined || v === null) return false;
        if (typeof v === 'boolean') return v;
        if (typeof v === 'string') {
          const text = v.trim().toLowerCase();
          if (text === '' || text === '0' || text === 'false' || text === 'off' || text === 'no') return false;
          if (text === '1' || text === 'true' || text === 'on' || text === 'yes') return true;
        }
        return v;
      }, z.boolean().default(false)),
      IDENTITY_CONTACT_CHANGE_TTL_SECONDS: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(86_400).optional()),
      IDENTITY_CONTACT_CHANGE_MAX_ATTEMPTS: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(5).optional()),
      IDENTITY_MAIL_TRANSPORT: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return typeof v === 'string' ? v.trim() : v;
      }, z.string().optional()),
      IDENTITY_MAIL_GATEWAY_URL: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return typeof v === 'string' ? v.trim() : v;
      }, z.string().optional()),
      IDENTITY_MAIL_GATEWAY_KEY: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return typeof v === 'string' ? v.trim() : v;
      }, z.string().optional()),
      IDENTITY_MAIL_FROM: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return typeof v === 'string' ? v.trim() : v;
      }, z.string().optional()),
      IDENTITY_MAIL_LINK_BASE: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return typeof v === 'string' ? v.trim() : v;
      }, z.string().optional()),
      IDENTITY_MAIL_CONSOLE_LINK_BASE: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return typeof v === 'string' ? v.trim() : v;
      }, z.string().optional()),
      IDENTITY_LOCAL_MAIL_OUTBOX: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return typeof v === 'string' ? v.trim() : v;
      }, z.string().optional()),
      IDENTITY_SMS_TRANSPORT: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return typeof v === 'string' ? v.trim() : v;
      }, z.string().optional()),
      IDENTITY_LOCAL_SMS_OUTBOX: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return typeof v === 'string' ? v.trim() : v;
      }, z.string().optional()),
      IDENTITY_EMAIL_CONFIRM_TTL_SECONDS: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(86_400).optional()),
      IDENTITY_EMAIL_CONFIRM_RATE_MAX: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(1_000).optional()),
      IDENTITY_EMAIL_CONFIRM_RATE_WINDOW_SECONDS: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(86_400).optional()),
      IDENTITY_EMAIL_CONFIRM_SOURCE_RATE_MAX: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(10_000).optional()),
      IDENTITY_EMAIL_CONFIRM_RESEND_SECONDS: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(3_600).optional()),
      IDENTITY_EMAIL_CONFIRM_CODE_MAX_ATTEMPTS: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(10).optional()),
      /**
       * Owner-published minimum age to open an account (I-kyc-compliance-06). NO DEFAULT: blank / unset refuses
       * every sign-up (`identity.age_rule_unset`). Never invent 18.
       */
      IDENTITY_SIGNUP_MIN_AGE_YEARS: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(25).optional()),
      /**
       * Owner-published lifetime of a sign-in code, in seconds (I-signin-sessions-19). NO DEFAULT: blank / unset refuses
       * every code sign-in (`auth.codes_unwired`), as do the four sign-in code numbers below. One day is the ceiling.
       */
      IDENTITY_LOGIN_CODE_TTL_SECONDS: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(86400).optional()),
      /**
       * Owner-published wrong codes allowed per sign-in code before it locks. NO DEFAULT (`auth.codes_unwired`).
       * The ceiling is 5.
       */
      IDENTITY_LOGIN_CODE_MAX_ATTEMPTS: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(5).optional()),
      /**
       * Owner-published seconds before another sign-in code may be sent. NO DEFAULT (`auth.codes_unwired`).
       */
      IDENTITY_LOGIN_CODE_RESEND_SECONDS: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(86400).optional()),
      /**
       * Owner-published sign-in codes per email or handle per window, resends included. NO DEFAULT
       * (`auth.codes_unwired`). The ceiling is technical, not a default budget.
       */
      IDENTITY_LOGIN_CODE_REQUEST_MAX: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(1000).optional()),
      /**
       * The window for IDENTITY_LOGIN_CODE_REQUEST_MAX, in seconds. NO DEFAULT (`auth.codes_unwired`).
       */
      IDENTITY_LOGIN_CODE_REQUEST_WINDOW_SECONDS: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(86400).optional()),
      /**
       * Owner-published sign-in codes per caller address inside the window, resends included. NO DEFAULT
       * (`auth.codes_unwired`). Ceiling is technical, not a default.
       */
      IDENTITY_LOGIN_CODE_SOURCE_REQUEST_MAX: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(10_000).optional()),
      IDENTITY_BREACHED_PASSWORDS_FILE: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.string().min(1).optional()),
      IDENTITY_NEW_DEVICE_CHECK: z.preprocess(
        (v) => {
          if (v === undefined || v === null) return undefined;
          if (typeof v === 'string' && v.trim() === '') return undefined;
          return v;
        },
        z.enum(['on', 'off']).optional(),
      ),
      /**
       * Owner-published lifetime of a waiting new-device sign-in, in seconds. NO DEFAULT: with the check on and this
       * blank, a new-device sign-in is refused (`auth.device_check_unwired`). One day is the ceiling.
       */
      IDENTITY_NEW_DEVICE_TTL_SECONDS: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(86400).optional()),
      IDENTITY_NEW_DEVICE_MAX_ATTEMPTS: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(5).optional()),
      IDENTITY_TRUSTED_DEVICE_TTL_SECONDS: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(315360000).optional()),
      IDENTITY_SIGNUP_CLOSED_COUNTRIES: z.preprocess(
        (v) =>
          typeof v === 'string'
            ? v
                .split(',')
                .map((c) => c.trim().toUpperCase())
                .filter(Boolean)
            : v === undefined || v === null
              ? []
              : v,
        z.array(z.string().regex(/^[A-Z]{2}$/)),
      ),
      IDENTITY_FOUNDER_SESSION_SCOPES: z
        .string()
        .optional()
        .transform((raw, ctx) => {
          try {
            return founderSessionScopesFromEnv(raw);
          } catch (err) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: err instanceof Error ? err.message : 'identity.founder_scope_invalid' });
            return z.NEVER;
          }
        }),
      /**
       * LOCAL AND TEST STACKS ONLY: the labelled TEST staff roster (`@intafaced/auth` `parseStaffTestRoster`), one
       * TEST member per role (support, compliance, risk, finance), each role's TEST session scopes and staff
       * permissions. Read raw at boot with the raw `APP_ENV`: a non-blank value refuses boot
       * (`identity.staff_test_roster_refused`) unless APP_ENV is exactly dev or test. NO DEFAULT and never set in
       * production: there the real staff roster and the built-in role mappings stay blank owner settings, every
       * built-in role refuses `identity.role_mapping_unset`, and the console admits founders only. The owner and
       * counsel set the real ones at launch prep (who is staff; what support, compliance and finance may do; whether
       * risk is a built-in role). The TEST value lives in tooling/profiles/test-owner-values/identity.json.
       */
      IDENTITY_STAFF_TEST_ROSTER: z.string().optional(),
      IDENTITY_ACCOUNT_CLOSE_ENABLED: z.preprocess((v) => {
        if (v === undefined || v === null) return false;
        if (typeof v === 'boolean') return v;
        if (typeof v === 'string') {
          const text = v.trim().toLowerCase();
          if (text === '' || text === '0' || text === 'false' || text === 'off' || text === 'no') return false;
          if (text === '1' || text === 'true' || text === 'on' || text === 'yes') return true;
        }
        return v;
      }, z.boolean().default(false)),
      /**
       * Owner-published cooling-off, in days, from 1 to 90.
       * Blank or unset refuses `identity.close_cooling_off_unset`. Never a default.
       * Do not set this in compose or in any env file.
       */
      IDENTITY_ACCOUNT_CLOSE_COOLING_OFF_DAYS: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return v;
      }, z.coerce.number().int().min(1).max(90).optional()),
      IDENTITY_CLOSURE_BANK_URL: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return typeof v === 'string' ? v.trim() : v;
      }, z.string().optional()),
      IDENTITY_CLOSURE_TRADE_URL: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return typeof v === 'string' ? v.trim() : v;
      }, z.string().optional()),
      IDENTITY_CLOSURE_P2P_URL: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'string' && v.trim() === '') return undefined;
        return typeof v === 'string' ? v.trim() : v;
      }, z.string().optional()),
      IDENTITY_TRADING_RESTRICT_REQUIRES_APPROVAL: z.preprocess((v) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v !== 'string') return v;
        const text = v.trim().toLowerCase();
        if (text === '') return undefined;
        if (text === '0' || text === 'false' || text === 'off') return false;
        if (text === '1' || text === 'true' || text === 'on') return true;
        return v;
      }, z.boolean().optional()),
      INTAFACED_FLAG_WAITLIST_ENABLED: z.string().optional(),
      INTAFACED_FLAG_REFERRAL_QUEUE: z.string().optional(),
    }),
  );

export const env = loadEnv(schema);
assertWebauthnPosture(env);
export type Env = typeof env;
