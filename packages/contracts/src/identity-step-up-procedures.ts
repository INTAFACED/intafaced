import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { SAME_PERSON_ACTION_TYPES } from './action-approval.js';
import { jsonValueSchema } from './procedure-strict-schema.js';
import { deviceApprovalSchema, deviceSigningStateSchema } from './device-signature.js';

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
    recoveryCode: z.string().trim().min(6).max(64).optional(),
    webauthn: webauthnShape.optional(),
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
