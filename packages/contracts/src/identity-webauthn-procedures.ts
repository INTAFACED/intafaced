import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { approvalId, authenticationOptions, registrationOptions, requestId, sessionOutput } from './identity-call-schemas.js';
import { jsonValueSchema } from './procedure-strict-schema.js';

// Written by tooling/codemod/call-records from the router; edit freely, the codemod only appends.
/** svc-identity `webauthn.*`, one record per call: svc-identity mounts each (`mountRecord`) and every app caller calls it by its record. */

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

/**
 * Retire one enrolled authenticator. Self-only via principal.
 * Missing/foreign id → removed:false (never confirms existence).
 */
export const IDENTITY_WEBAUTHN_REMOVE = defineProcedure({
  ...base,
  name: 'identity.webauthn.remove',
  kind: 'mutation',
  path: 'webauthn.remove',
  access: { caller: 'signedIn' },
  refusals: {},
  input: z.object({
    credentialId: z.string().min(1),
    clientRequestId: requestId.optional(),
    stepUpApprovalId: approvalId,
  }),
  output: z.object({ removed: z.boolean() }),
  samples: [
    { verdict: 'accept', input: { credentialId: 'placeholder' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_WEBAUTHN_AUTH_OPTIONS = defineProcedure({
  ...base,
  name: 'identity.webauthn.authOptions',
  kind: 'mutation',
  path: 'webauthn.authOptions',
  access: { caller: 'public' },
  refusals: {},
  input: z.object({ identifier: z.string().min(1) }),
  output: authenticationOptions,
  samples: [
    { verdict: 'accept', input: { identifier: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

/** Sign in with a passkey: the assertion for the options `authOptions` gave this identifier opens a session. */
export const IDENTITY_WEBAUTHN_AUTH_VERIFY = defineProcedure({
  ...base,
  name: 'identity.webauthn.authVerify',
  kind: 'mutation',
  path: 'webauthn.authVerify',
  access: { caller: 'public' },
  refusals: {},
  input: z.object({
    identifier: z.string().min(1),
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
    /** A native or API client's own device key (a browser's comes in `ifc_dk`), for the new-device check. */
    deviceKey: z.string().min(16).max(128).optional(),
  }),
  output: sessionOutput,
  samples: [
    {
      verdict: 'accept',
      input: {
        identifier: 'USDC',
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

export const IDENTITY_WEBAUTHN_REGISTER_OPTIONS = defineProcedure({
  ...base,
  name: 'identity.webauthn.registerOptions',
  kind: 'mutation',
  path: 'webauthn.registerOptions',
  access: { caller: 'signedIn' },
  refusals: {},
  input: z
    .object({
      label: z.string().max(256).optional(),
      clientRequestId: requestId.optional(),
      stepUpApprovalId: approvalId,
    })
    .optional(),
  output: registrationOptions,
  samples: [{ verdict: 'accept' }, { verdict: 'refuse', input: 42 }],
});

/** Limit required — omit never dumps credentials. */
export const IDENTITY_WEBAUTHN_LIST = defineProcedure({
  ...base,
  name: 'identity.webauthn.list',
  kind: 'query',
  path: 'webauthn.list',
  access: { caller: 'signedIn' },
  refusals: {},
  input: z.object({ limit: z.number().int().min(1).max(200) }),
  output: z.array(
    z.object({
      credentialId: z.string(),
      createdAt: z.string(),
      transports: z.array(z.string()).optional(),
    }),
  ),
  samples: [
    { verdict: 'accept', input: { limit: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_WEBAUTHN_REGISTER_VERIFY = defineProcedure({
  ...base,
  name: 'identity.webauthn.registerVerify',
  kind: 'mutation',
  path: 'webauthn.registerVerify',
  access: { caller: 'signedIn' },
  refusals: {},
  input: z.object({
    id: z.string().min(1),
    rawId: z.string().min(1),
    type: z.literal('public-key'),
    response: z.object({
      clientDataJSON: z.string().min(1),
      attestationObject: z.string().min(1),
      transports: z.array(z.string()).optional(),
    }),
    clientExtensionResults: z.record(z.string(), jsonValueSchema).optional(),
    label: z.string().max(256).optional(),
    clientRequestId: requestId.optional(),
    stepUpApprovalId: approvalId,
  }),
  output: z.object({ credentialId: z.string() }),
  samples: [
    {
      verdict: 'accept',
      input: { id: 'USDC', rawId: 'USDC', type: 'public-key', response: { clientDataJSON: 'USDC', attestationObject: 'USDC' } },
    },
    { verdict: 'refuse', input: 42 },
  ],
});
