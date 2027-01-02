import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { withdrawTokenApprovalSchema } from './device-signature.js';
import { signInChallengeSchema, signInChallengeProofSchema } from './identity-signin-challenge.js';
import { kycTradingChecksRunInputSchema } from './identity-kyc-trading-checks.js';
import { completedSchema, deadLinkSchema, limitsSchema } from './customer-public-password-recovery.js';
import { loggedOutEverywhereSchema } from './identity-account-room.js';
import {
  ACCOUNT_TYPES,
  clientRequestId,
  loginCodeAccepted,
  SELF_FREEZE_REASONS,
  sessionOutput,
  signUpTradingSchema,
  signUpOpened,
  socialProviderName,
  stepUpApprovalId,
  authenticationOptions,
  walletChallengeInput,
  walletChallengeOutput,
  walletAnswerFields,
  withOwnerProofOrMail,
} from './identity-call-schemas.js';
import { jsonValueSchema } from './procedure-strict-schema.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const IDENTITY_AUTH_CHALLENGE = defineProcedure({
  ...base,
  name: 'identity.auth.challenge',
  kind: 'mutation',
  path: 'auth.challenge',
  access: { caller: 'public' },
  refusals: {},
  input: NO_INPUT,
  output: signInChallengeSchema,
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_AUTH_DEVICE_APPROVE = defineProcedure({
  ...base,
  name: 'identity.auth.deviceApprove',
  kind: 'mutation',
  path: 'auth.deviceApprove',
  access: { caller: 'public' },
  refusals: {},
  input: z
    .object({
      flowId: z.string().guid(),
      secret: z.string().min(16).max(128),
      code: z.string().trim().min(1).max(12),
      deviceKey: z.string().min(16).max(128).optional(),
    })
    .strict(),
  output: sessionOutput,
  samples: [
    { verdict: 'accept', input: { flowId: '11111111-1111-4111-8111-111111111111', secret: 'placeholderxxxxx', code: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_AUTH_DEVICE_COMPLETE = defineProcedure({
  ...base,
  name: 'identity.auth.deviceComplete',
  kind: 'mutation',
  path: 'auth.deviceComplete',
  access: { caller: 'public' },
  refusals: {},
  input: z
    .object({ flowId: z.string().guid(), secret: z.string().min(16).max(128), deviceKey: z.string().min(16).max(128).optional() })
    .strict(),
  output: sessionOutput,
  samples: [
    { verdict: 'accept', input: { flowId: '11111111-1111-4111-8111-111111111111', secret: 'placeholderxxxxx' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_AUTH_CHANGE_PASSWORD = defineProcedure({
  ...base,
  name: 'identity.auth.changePassword',
  kind: 'mutation',
  path: 'auth.changePassword',
  access: { caller: 'signedIn' },
  refusals: {},
  input: z.object({
    currentPassword: z.string().min(1).max(200),
    newPassword: z.string().max(200),
    clientRequestId: clientRequestId.optional(),
    stepUpApprovalId,
  }),
  output: z.object({ ok: z.literal(true) }),
  samples: [
    { verdict: 'accept', input: { currentPassword: 'placeholder', newPassword: 'placeholder' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_AUTH_SELF_FREEZE_STATUS = defineProcedure({
  ...base,
  name: 'identity.auth.selfFreezeStatus',
  kind: 'query',
  path: 'auth.selfFreezeStatus',
  access: { caller: 'signedIn' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({ frozen: z.boolean(), reason: z.enum(SELF_FREEZE_REASONS).nullable(), since: z.string().nullable() }),
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_AUTH_SELF_FREEZE = defineProcedure({
  ...base,
  name: 'identity.auth.selfFreeze',
  kind: 'mutation',
  path: 'auth.selfFreeze',
  access: { caller: 'signedIn' },
  refusals: {},
  input: withOwnerProofOrMail({ reason: z.enum(SELF_FREEZE_REASONS) }),
  output: z.object({ frozen: z.literal(true), reason: z.enum(SELF_FREEZE_REASONS), since: z.string(), changed: z.boolean() }),
  samples: [
    { verdict: 'accept', input: { reason: 'compromise', password: 'placeholder' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_AUTH_REQUEST_EMAIL_CONFIRMATION = defineProcedure({
  ...base,
  name: 'identity.auth.requestEmailConfirmation',
  kind: 'mutation',
  path: 'auth.requestEmailConfirmation',
  access: { caller: 'signedIn' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({ accepted: z.literal(true) }),
  samples: [{ verdict: 'accept' }],
});

/** The language of the mail with the code. Left out, it is English. */
const mailLang = z.enum(['en', 'es']).optional();

export const IDENTITY_AUTH_LOGIN_CODE_REQUEST = defineProcedure({
  ...base,
  name: 'identity.auth.loginCodeRequest',
  kind: 'mutation',
  path: 'auth.loginCodeRequest',
  access: { caller: 'public' },
  refusals: {},
  input: z.object({ identifier: z.string().trim().min(1).max(320), lang: mailLang }),
  output: loginCodeAccepted,
  samples: [
    { verdict: 'accept', input: { identifier: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_AUTH_LOGIN_WITH_CODE = defineProcedure({
  ...base,
  name: 'identity.auth.loginWithCode',
  kind: 'mutation',
  path: 'auth.loginWithCode',
  access: { caller: 'public' },
  refusals: {},
  input: z.object({
    flowId: z.string().guid(),
    code: z.string().trim().min(1).max(12),
    totpCode: z.string().trim().min(1).max(64).optional(),
    deviceKey: z.string().min(16).max(128).optional(),
  }),
  output: z.union([sessionOutput, signUpOpened]),
  samples: [
    { verdict: 'accept', input: { flowId: '11111111-1111-4111-8111-111111111111', code: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

/** Signs in whoever passed the login in front of the beta. Everywhere else, and for everybody else, it says to sign in. */
export const IDENTITY_AUTH_OUTER_LOGIN = defineProcedure({
  ...base,
  name: 'identity.auth.outerLogin',
  kind: 'mutation',
  path: 'auth.outerLogin',
  access: { caller: 'public' },
  refusals: {},
  input: z.object({ ticket: z.string().min(1).max(2_000).optional() }).strict(),
  output: z.union([sessionOutput.extend({ opened: z.boolean() }), z.object({ next: z.literal('sign_in') })]),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: { email: 'new@example.com' } },
  ],
});

export const IDENTITY_AUTH_LOGIN_CODE_RESEND = defineProcedure({
  ...base,
  name: 'identity.auth.loginCodeResend',
  kind: 'mutation',
  path: 'auth.loginCodeResend',
  access: { caller: 'public' },
  refusals: {},
  input: z.object({ flowId: z.string().guid(), lang: mailLang }),
  output: loginCodeAccepted,
  samples: [
    { verdict: 'accept', input: { flowId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_AUTH_CONFIRM_EMAIL = defineProcedure({
  ...base,
  name: 'identity.auth.confirmEmail',
  kind: 'mutation',
  path: 'auth.confirmEmail',
  access: { caller: 'public' },
  refusals: {},
  input: z.object({ token: z.string().trim().min(1).max(500) }),
  output: z.object({ confirmed: z.literal(true) }),
  samples: [
    { verdict: 'accept', input: { token: 'placeholder' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_AUTH_DEAD_LINK = defineProcedure({
  ...base,
  name: 'identity.auth.deadLink',
  kind: 'mutation',
  path: 'auth.deadLink',
  access: { caller: 'public' },
  refusals: {},
  input: z.object({ kind: z.enum(['email', 'reset']), token: z.string().trim().max(500) }),
  output: deadLinkSchema,
  samples: [
    { verdict: 'accept', input: { kind: 'email', token: 'placeholder' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_AUTH_REQUEST_HANDLE_RECOVERY = defineProcedure({
  ...base,
  name: 'identity.auth.requestHandleRecovery',
  kind: 'mutation',
  path: 'auth.requestHandleRecovery',
  access: { caller: 'public' },
  refusals: {},
  input: z.object({ email: z.string().trim().email().max(320) }),
  output: z.object({ accepted: z.literal(true) }),
  samples: [
    { verdict: 'accept', input: { email: 'a@example.com' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_AUTH_PASSWORD_RESET_LIMITS = defineProcedure({
  ...base,
  name: 'identity.auth.passwordResetLimits',
  kind: 'query',
  path: 'auth.passwordResetLimits',
  access: { caller: 'public' },
  refusals: {},
  input: NO_INPUT,
  output: limitsSchema,
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_AUTH_REQUEST_PASSWORD_RESET = defineProcedure({
  ...base,
  name: 'identity.auth.requestPasswordReset',
  kind: 'mutation',
  path: 'auth.requestPasswordReset',
  access: { caller: 'public' },
  refusals: {},
  input: z.object({ email: z.string().trim().email().max(320) }),
  output: z.object({ accepted: z.literal(true) }),
  samples: [
    { verdict: 'accept', input: { email: 'a@example.com' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_AUTH_COMPLETE_PASSWORD_RESET = defineProcedure({
  ...base,
  name: 'identity.auth.completePasswordReset',
  kind: 'mutation',
  path: 'auth.completePasswordReset',
  access: { caller: 'public' },
  refusals: {},
  input: z.object({
    email: z.string().trim().email().max(320).optional(),
    code: z.string().trim().min(1).max(200),
    newPassword: z.string().max(200),
  }),
  output: completedSchema,
  samples: [
    { verdict: 'accept', input: { code: 'USDC', newPassword: 'placeholder' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_AUTH_SIGN_UP_PASSWORD_SCREENING = defineProcedure({
  ...base,
  name: 'identity.auth.signUpPasswordScreening',
  kind: 'query',
  path: 'auth.signUpPasswordScreening',
  access: { caller: 'public' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({ breachedList: z.enum(['on', 'unset']) }),
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_AUTH_SIGN_UP_FINISH = defineProcedure({
  ...base,
  name: 'identity.auth.signUpFinish',
  kind: 'mutation',
  path: 'auth.signUpFinish',
  access: { caller: 'public' },
  refusals: {},
  input: z.object({
    flowId: z.string().guid(),
    ticket: z.string().min(16).max(128),
    email: z.string().trim().email().max(320),
    legalName: kycTradingChecksRunInputSchema.shape.legalName,
    handle: z
      .string()
      .regex(/^[a-zA-Z0-9_]{3,32}$/, 'handle must be 3-32 letters, numbers or underscores')
      .optional(),
    /** Left out, the account has none: they sign in with a mailed code, and can add a password or a passkey later. */
    password: z.string().max(200).optional(),
    country: z.string().trim().length(2),
    subdivision: z.string().trim().min(4).max(6).optional(),
    nationality: z.string().trim().min(2).max(6).optional(),
    usPerson: z.boolean().optional(),
    dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date of birth must be YYYY-MM-DD'),
    accountType: z.enum(ACCOUNT_TYPES),
    inviteToken: z.string().guid().optional(),
  }),
  output: sessionOutput.extend({ accountType: z.enum(ACCOUNT_TYPES), trading: signUpTradingSchema }),
  samples: [
    {
      verdict: 'accept',
      input: {
        flowId: '11111111-1111-4111-8111-111111111111',
        ticket: 'placeholder-ticket',
        email: 'new@example.com',
        legalName: 'TEST Person',
        password: 'placeholder',
        country: 'en',
        dateOfBirth: '2026-01-01',
        accountType: 'individual',
      },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

/**
 * Finishes a sign-up without the questions about the person, for whoever passed the login in front of the beta: `passed` is
 * that front's ticket, and it writes it there itself. Everywhere else, and for everybody else, it says to ask about them.
 */
export const IDENTITY_AUTH_SIGN_UP_SHORT = defineProcedure({
  ...base,
  name: 'identity.auth.signUpShort',
  kind: 'mutation',
  path: 'auth.signUpShort',
  access: { caller: 'public' },
  refusals: {},
  input: z
    .object({
      flowId: z.string().guid(),
      ticket: z.string().min(16).max(128),
      email: z.string().trim().email().max(320),
      inviteToken: z.string().guid().optional(),
      passed: z.string().min(1).max(2_000).optional(),
    })
    .strict(),
  output: z.union([sessionOutput, z.object({ next: z.literal('about_you') })]),
  samples: [
    {
      verdict: 'accept',
      input: { flowId: '11111111-1111-4111-8111-111111111111', ticket: 'placeholder-ticket', email: 'new@example.com' },
    },
    { verdict: 'refuse', input: { email: 'new@example.com' } },
  ],
});

export const IDENTITY_AUTH_OAUTH_START = defineProcedure({
  ...base,
  name: 'identity.auth.oauthStart',
  kind: 'mutation',
  path: 'auth.oauthStart',
  access: { caller: 'public' },
  refusals: {},
  input: z.object({ provider: socialProviderName }).strict(),
  output: z.object({ provider: z.string(), authorizationUrl: z.string(), expiresAt: z.string() }).strict(),
  samples: [
    { verdict: 'accept', input: { provider: 'x' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_AUTH_SUB_ACCOUNT_SESSION = defineProcedure({
  ...base,
  name: 'identity.auth.subAccountSession',
  kind: 'mutation',
  path: 'auth.subAccountSession',
  access: { caller: 'signedIn' },
  refusals: {},
  input: z.object({ subAccountId: z.string().guid() }),
  output: z.object({
    accessToken: z.string(),
    expiresAt: z.string(),
    userId: z.string(),
    subAccountId: z.string(),
    label: z.string(),
    refreshable: z.literal(false),
  }),
  samples: [
    { verdict: 'accept', input: { subAccountId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_AUTH_OWNER_PROOF_OPTIONS = defineProcedure({
  ...base,
  name: 'identity.auth.ownerProofOptions',
  kind: 'mutation',
  path: 'auth.ownerProofOptions',
  access: { caller: 'person' },
  refusals: {},
  input: NO_INPUT,
  output: authenticationOptions,
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_AUTH_STEP_UP_OPTIONS = defineProcedure({
  ...base,
  name: 'identity.auth.stepUpOptions',
  kind: 'mutation',
  path: 'auth.stepUpOptions',
  access: { caller: 'signedIn' },
  refusals: {},
  input: NO_INPUT,
  output: authenticationOptions,
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_AUTH_LOGOUT_ALL = defineProcedure({
  ...base,
  name: 'identity.auth.logoutAll',
  kind: 'mutation',
  path: 'auth.logoutAll',
  access: { caller: 'person' },
  refusals: {},
  input: NO_INPUT,
  output: loggedOutEverywhereSchema,
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_AUTH_LOGIN = defineProcedure({
  ...base,
  name: 'identity.auth.login',
  kind: 'mutation',
  path: 'auth.login',
  access: { caller: 'public' },
  refusals: {},
  input: z.object({
    identifier: z.string().min(1),
    password: z.string().min(1),
    totpCode: z.string().optional(),
    deviceKey: z.string().min(16).max(128).optional(),
    challenge: signInChallengeProofSchema.optional(),
  }),
  output: sessionOutput,
  samples: [
    { verdict: 'accept', input: { identifier: 'USDC', password: 'placeholder' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_AUTH_REGISTER = defineProcedure({
  ...base,
  name: 'identity.auth.register',
  kind: 'mutation',
  path: 'auth.register',
  access: { caller: 'public' },
  refusals: {},
  input: z.object({
    handle: z.string().regex(/^[a-zA-Z0-9_]{3,32}$/, 'handle must be 3-32 letters, numbers or underscores'),
    email: z.string().email(),
    password: z.string().min(12).max(200),
    region: z.string().length(2).optional(),
    deviceKey: z.string().min(16).max(128).optional(),
    referrerId: z.string().guid().optional(),
  }),
  output: sessionOutput,
  samples: [
    { verdict: 'accept', input: { handle: 'USDC', email: 'a@example.com', password: 'placeholderx' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_AUTH_FOUNDER_ENROLMENT_STATUS = defineProcedure({
  ...base,
  name: 'identity.auth.founderEnrolmentStatus',
  kind: 'query',
  path: 'auth.founderEnrolmentStatus',
  access: { caller: 'public' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({ open: z.boolean() }),
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_AUTH_REFRESH = defineProcedure({
  ...base,
  name: 'identity.auth.refresh',
  kind: 'mutation',
  path: 'auth.refresh',
  access: { caller: 'public' },
  refusals: {},
  input: z
    .object({
      refreshToken: z.string().min(1).optional(),
      idle: z.boolean().optional(),
    })
    .optional(),
  output: sessionOutput,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_AUTH_LOGOUT = defineProcedure({
  ...base,
  name: 'identity.auth.logout',
  kind: 'mutation',
  path: 'auth.logout',
  access: { caller: 'public' },
  refusals: {},
  input: z.object({ refreshToken: z.string().min(1).optional() }).optional(),
  output: z.object({ ok: z.literal(true) }),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_AUTH_WALLET_CHALLENGE = defineProcedure({
  ...base,
  name: 'identity.auth.walletChallenge',
  kind: 'mutation',
  path: 'auth.walletChallenge',
  access: { caller: 'public' },
  refusals: {},
  input: walletChallengeInput,
  output: walletChallengeOutput,
  samples: [
    { verdict: 'accept', input: { address: 'USDC', chainId: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_AUTH_WALLET_SIGN_IN = defineProcedure({
  ...base,
  name: 'identity.auth.walletSignIn',
  kind: 'mutation',
  path: 'auth.walletSignIn',
  access: { caller: 'public' },
  refusals: {},
  input: z
    .object({
      ...walletAnswerFields,
      totpCode: z.string().trim().min(1).max(64).optional(),
      deviceKey: z.string().min(16).max(128).optional(),
    })
    .strict(),
  output: sessionOutput,
  samples: [
    { verdict: 'accept', input: { flowId: '11111111-1111-4111-8111-111111111111', message: 'USDC', signature: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_AUTH_CONFIRM_EMAIL_CODE = defineProcedure({
  ...base,
  name: 'identity.auth.confirmEmailCode',
  kind: 'mutation',
  path: 'auth.confirmEmailCode',
  access: { caller: 'signedIn' },
  refusals: {},
  input: z.object({
    code: z
      .string()
      .trim()
      .regex(/^\d{6}$/),
  }),
  output: z.object({ confirmed: z.literal(true) }),
  samples: [
    { verdict: 'accept', input: { code: '000000' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_AUTH_STEP_UP = defineProcedure({
  ...base,
  name: 'identity.auth.stepUp',
  kind: 'mutation',
  path: 'auth.stepUp',
  access: { caller: 'signedIn' },
  refusals: {},
  input: z
    .object({
      totpCode: z
        .string()
        .regex(/^(\d{6}|[0-9A-Fa-f]{5}-[0-9A-Fa-f]{5})$/)
        .optional(),
      webauthn: z
        .object({
          id: z.string().min(1),
          rawId: z.string().min(1),
          type: z.literal('public-key'),
          response: z.object({
            clientDataJSON: z.string().min(1),
            authenticatorData: z.string().min(1),
            signature: z.string().min(1),
            userHandle: z.string().nullish(),
          }),
          clientExtensionResults: z.record(z.string(), jsonValueSchema).optional(),
        })
        .optional(),
      deviceApproval: withdrawTokenApprovalSchema.optional(),
    })
    .refine((v) => Boolean(v.totpCode) !== Boolean(v.webauthn), {
      message: 'Provide exactly one of totpCode or webauthn',
    }),
  checks: { answer_holds: { at: 'input', says: 'Provide exactly one of totpCode or webauthn' } },
  output: z.object({ accessToken: z.string(), expiresAt: z.string(), scopes: z.array(z.string()) }),
  samples: [
    { verdict: 'accept', input: { totpCode: '000000' } },
    { verdict: 'refuse', input: 42 },
    { verdict: 'refuse', by: 'answer_holds', input: {} },
  ],
});

export const IDENTITY_AUTH_LOGIN_SECOND_STEP_PASSKEY = defineProcedure({
  ...base,
  name: 'identity.auth.loginSecondStepPasskey',
  kind: 'mutation',
  path: 'auth.loginSecondStepPasskey',
  access: { caller: 'public' },
  refusals: {},
  input: z.object({
    credential: z.object({
      id: z.string().min(1),
      rawId: z.string().min(1),
      type: z.literal('public-key'),
      response: z.object({
        clientDataJSON: z.string().min(1),
        authenticatorData: z.string().min(1),
        signature: z.string().min(1),
        userHandle: z.string().nullish(),
      }),
      clientExtensionResults: z.record(z.string(), jsonValueSchema).optional(),
    }),
    deviceKey: z.string().min(16).max(128).optional(),
  }),
  output: sessionOutput,
  samples: [
    {
      verdict: 'accept',
      input: {
        credential: {
          id: 'USDC',
          rawId: 'USDC',
          type: 'public-key',
          response: { clientDataJSON: 'USDC', authenticatorData: 'USDC', signature: 'USDC' },
        },
      },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_AUTH_STEP_UP_PAY = defineProcedure({
  ...base,
  name: 'identity.auth.stepUpPay',
  kind: 'mutation',
  path: 'auth.stepUpPay',
  access: { caller: 'signedIn' },
  refusals: {},
  input: z.object({
    merchantId: z.string().guid(),
    scopes: z
      .array(z.enum(['pay:refund', 'pay:payout']))
      .min(1)
      .max(2),
    factorProof: z.union([
      z.object({ totpCode: z.string().regex(/^\d{6}$/) }).strict(),
      z
        .object({
          webauthn: z.object({
            id: z.string().min(1),
            rawId: z.string().min(1),
            type: z.literal('public-key'),
            response: z.object({
              clientDataJSON: z.string().min(1),
              authenticatorData: z.string().min(1),
              signature: z.string().min(1),
              userHandle: z.string().nullish(),
            }),
            clientExtensionResults: z.record(z.string(), jsonValueSchema.optional().nonoptional()).optional(),
          }),
        })
        .strict(),
      z.object({ proofId: z.string().guid() }).strict(),
    ]),
  }),
  output: z.object({
    accessToken: z.string(),
    expiresAt: z.string(),
    scopes: z.array(z.string()),
    refreshable: z.literal(false),
  }),
  samples: [
    {
      verdict: 'accept',
      input: { merchantId: '11111111-1111-4111-8111-111111111111', scopes: ['pay:refund'], factorProof: { totpCode: '000000' } },
    },
    { verdict: 'refuse', input: 42 },
  ],
});
