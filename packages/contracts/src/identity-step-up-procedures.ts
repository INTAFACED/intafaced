import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { SAME_PERSON_ACTION_TYPES } from './action-approval.js';
import { jsonValueSchema } from './procedure-strict-schema.js';
import { deviceApprovalSchema, deviceSigningStateSchema } from './device-signature.js';

/** Written by tooling/codemod/call-records from the router; edit freely, the codemod only appends. */
/** svc-identity `stepUp.*`, one record per call: svc-identity mounts each (`mountRecord`) and every app caller calls it by its record. */

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const amountField = z.string().regex(/^\d+(\.\d{1,18})?$/);

export const beginInput = z
  .object({
    scope: z.enum(SAME_PERSON_ACTION_TYPES),
    purpose: z.string().min(1).max(64),
    amount: amountField.optional(),
    target: z.string().min(1).max(256).optional(),
    fields: z.record(z.string().min(1).max(64), z.string().max(4000)),
  })
  .strict();

export const ceremonyOutput = z.object({
  challengeId: z.string().guid(),
  expiresAt: z.string().datetime({ offset: true }),
  scope: z.string(),
  purpose: z.string(),
  amount: z.string().nullable(),
  target: z.string().nullable(),
  totp: z.boolean(),
  webauthn: z
    .object({
      challenge: z.string(),
      timeout: z.number(),
      rpId: z.string(),
      allowCredentials: z.array(
        z.object({
          type: z.literal('public-key'),
          id: z.string(),
          transports: z.array(z.string()).optional(),
        }),
      ),
      userVerification: z.literal('required'),
    })
    .nullable(),
  /**
   * Whether this step-up must also be signed by this device's hybrid key, and with which key; with the payload
   * hash the device signs. Absent from a service that predates it, which reads as not required.
   */
  device: deviceSigningStateSchema.optional(),
  payloadHash: z
    .string()
    .regex(/^sha256:[0-9a-f]{64}$/)
    .optional(),
});

export const webauthnShape = z.object({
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
});

export const completeInput = z
  .object({
    challengeId: z.string().guid(),
    totpCode: z
      .string()
      .regex(/^\d{6}$/)
      .optional(),
    /** Only for the authenticator's own replace and turn-off: the person who lost the app proves with a recovery code. */
    recoveryCode: z.string().trim().min(6).max(64).optional(),
    webauthn: webauthnShape.optional(),
    /** This device's hybrid signature over `deviceApprovalMessage`, when `begin` said it is required. Not a factor. */
    deviceApproval: deviceApprovalSchema.optional(),
  })
  .strict()
  .refine((value) => [value.totpCode, value.recoveryCode, value.webauthn].filter(Boolean).length === 1, {
    message: 'Provide exactly one of totpCode, recoveryCode or webauthn',
  });

export const approvalOutput = z.object({
  stepUpApprovalId: z.string().guid(),
  expiresAt: z.string().datetime({ offset: true }),
  scope: z.string(),
  purpose: z.string(),
  amount: z.string().nullable(),
  target: z.string().nullable(),
});

/**
 * Start a confirmation for one payment. Returns a passkey challenge when
 * the account has a passkey, and `totp: true` when a six-digit code will
 * be accepted. Recovery codes are not a method. The result is not an
 * approval and not an access token.
 */
export const IDENTITY_STEP_UP_BEGIN = defineProcedure({
  ...base,
  name: 'identity.stepUp.begin',
  kind: 'mutation',
  path: 'stepUp.begin',
  access: { caller: 'signedIn' },
  refusals: {},
  input: beginInput,
  output: ceremonyOutput,
  samples: [
    { verdict: 'accept', input: { scope: 'bank.step_up.transfers.toUser', purpose: 'USDC', fields: {} } },
    { verdict: 'refuse', input: 42 },
  ],
});

/**
 * Prove the fresh factor and mint `stepUpApprovalId`. Bound to this user,
 * this session, this scope, and the amount and target from begin. The
 * consuming service spends it once. No access token is returned.
 */
export const IDENTITY_STEP_UP_COMPLETE = defineProcedure({
  ...base,
  name: 'identity.stepUp.complete',
  kind: 'mutation',
  path: 'stepUp.complete',
  access: { caller: 'signedIn' },
  refusals: {},
  input: completeInput,
  checks: { complete_input_holds: { at: 'input', says: 'Provide exactly one of totpCode, recoveryCode or webauthn' } },
  output: approvalOutput,
  samples: [
    { verdict: 'accept', input: { challengeId: '11111111-1111-4111-8111-111111111111', totpCode: '000000' } },
    { verdict: 'refuse', input: 42 },
    { verdict: 'refuse', by: 'complete_input_holds', input: { challengeId: '11111111-1111-4111-8111-111111111111' } },
  ],
});
