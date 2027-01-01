import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { embeddedWalletPasskeySchema } from './protocol-embedded-wallet.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const identityEmbeddedWalletProvisionOutputSchema = z.object({
  walletId: z.string().regex(/^[A-Za-z0-9_/-]{1,160}$/),
  address: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  ownerRef: z.string().min(1),
});

export const IDENTITY_EMBEDDED_WALLET_PROVISION = defineProcedure({
  ...base,
  name: 'identity.embeddedWallet.provision',
  kind: 'mutation',
  path: 'embeddedWallet.provision',
  access: { caller: 'service', callers: ['svc-protocol'] },
  refusals: {
    'wallet.embedded_provider_unset': 'PRECONDITION_FAILED',
    'wallet.embedded_route_not_owner': 'FORBIDDEN',
    'wallet.embedded_provider_down': 'SERVICE_UNAVAILABLE',
    'wallet.embedded_wallet_mismatch': 'CONFLICT',
  },
  input: z.object({ passkey: embeddedWalletPasskeySchema }),
  output: identityEmbeddedWalletProvisionOutputSchema,
  samples: [
    { verdict: 'accept', input: { passkey: { credentialId: 'TEST-credential', publicKey: 'TEST-key', algorithm: -7 } } },
    { verdict: 'refuse', input: { passkey: { credentialId: 'TEST-credential', publicKey: 'TEST-key', algorithm: -8 } } },
    { verdict: 'refuse', input: {} },
  ],
});

export const IDENTITY_EMBEDDED_WALLET_ROUTES = ['owner', 'test'] as const;
export type IdentityEmbeddedWalletRoute = (typeof IDENTITY_EMBEDDED_WALLET_ROUTES)[number];

export const IDENTITY_EMBEDDED_WALLET_ROUTE = defineProcedure({
  ...base,
  name: 'identity.embeddedWallet.route',
  kind: 'query',
  path: 'embeddedWallet.route',
  access: { caller: 'scope', scope: 'identity:read', person: true },
  refusals: {},
  input: NO_INPUT,
  output: z.object({ at: z.enum(IDENTITY_EMBEDDED_WALLET_ROUTES) }),
  samples: [{ verdict: 'accept' }],
});

/** Whoever lost the device that opens their wallet gets back in with a code mailed by the wallet's provider, after a wait that they can stop. */
export const WALLET_RECOVERY_REFUSALS = {
  /** Nobody set how long the wait is, or the wait would protect nobody here. */
  'identity.wallet_recovery_unset': 'PRECONDITION_FAILED',
  'identity.wallet_recovery_no_wallet': 'NOT_FOUND',
  /** Its owner never turned it on with their passkey. */
  'identity.wallet_recovery_no_mail': 'PRECONDITION_FAILED',
  'identity.wallet_recovery_frozen': 'FORBIDDEN',
  'identity.wallet_recovery_too_many': 'TOO_MANY_REQUESTS',
  'identity.wallet_recovery_waits': 'CONFLICT',
  /** It was stopped, it ran out, or it is done. */
  'identity.wallet_recovery_over': 'CONFLICT',
  'identity.wallet_recovery_code': 'BAD_REQUEST',
  'identity.wallet_recovery_down': 'SERVICE_UNAVAILABLE',
} as const;
export type WalletRecoveryRefusal = keyof typeof WALLET_RECOVERY_REFUSALS;

const PERSON_READS = { caller: 'scope', scope: 'identity:read', person: true } as const;
const PERSON_WRITES = { caller: 'scope', scope: 'identity:write', person: true } as const;
const instant = z.string().datetime({ offset: true });
const providerRef = z.string().regex(/^[A-Za-z0-9-]{1,64}$/);

export const walletRecoverySchema = z.object({
  since: instant,
  /** From then on the code can be mailed. Until then nobody gets in. */
  dueAt: instant,
  isDue: z.boolean(),
  /** After this it begins anew. */
  endsAt: instant,
});
export type WalletRecovery = z.infer<typeof walletRecoverySchema>;

/** Their wallet as its provider has it right now. */
export const identityEmbeddedWalletKeptOutputSchema = z.object({
  wallet: z
    .object({
      organizationId: providerRef,
      ownerId: providerRef,
      passkeys: z.array(z.object({ id: providerRef, credentialId: z.string().max(1400) })),
      /** The address a code would go to, mostly hidden. Null: no mail lets them back in. */
      mail: z.string().nullable(),
    })
    .nullable(),
  /** Their own confirmed address, where a code can go if they turn it on. Null: there is none, or it can't be turned on here. */
  offers: z.object({ mail: z.string(), waitSeconds: z.number().int().min(0) }).nullable(),
});
export type IdentityEmbeddedWalletKept = z.infer<typeof identityEmbeddedWalletKeptOutputSchema>;

export const IDENTITY_EMBEDDED_WALLET_KEPT = defineProcedure({
  ...base,
  name: 'identity.embeddedWallet.kept',
  kind: 'query',
  path: 'embeddedWallet.kept',
  access: PERSON_READS,
  refusals: { 'identity.wallet_recovery_down': 'SERVICE_UNAVAILABLE' },
  input: NO_INPUT,
  output: identityEmbeddedWalletKeptOutputSchema,
  samples: [{ verdict: 'accept' }],
});

/** The one that runs, if any. Every device of theirs asks this, so nobody else is asked for it. */
export const IDENTITY_EMBEDDED_WALLET_RECOVERY = defineProcedure({
  ...base,
  name: 'identity.embeddedWallet.recovery',
  kind: 'query',
  path: 'embeddedWallet.recovery',
  access: PERSON_READS,
  refusals: {},
  input: NO_INPUT,
  output: z.object({ recovery: walletRecoverySchema.nullable() }),
  samples: [{ verdict: 'accept' }],
});

/** The wait begins, and its owner is told everywhere. Asked again while one runs, it is the same one. */
export const IDENTITY_EMBEDDED_WALLET_RECOVERY_START = defineProcedure({
  ...base,
  name: 'identity.embeddedWallet.recoveryStart',
  kind: 'mutation',
  path: 'embeddedWallet.recoveryStart',
  access: PERSON_WRITES,
  refusals: WALLET_RECOVERY_REFUSALS,
  input: NO_INPUT,
  output: z.object({ recovery: walletRecoverySchema }),
  samples: [{ verdict: 'accept' }],
});

/** From any device where they are signed in, until it is done. */
export const IDENTITY_EMBEDDED_WALLET_RECOVERY_STOP = defineProcedure({
  ...base,
  name: 'identity.embeddedWallet.recoveryStop',
  kind: 'mutation',
  path: 'embeddedWallet.recoveryStop',
  access: PERSON_WRITES,
  refusals: {},
  input: NO_INPUT,
  /** `opened`: a code was right before that, so a new passkey may open it already. */
  output: z.object({ stopped: z.boolean(), opened: z.boolean() }),
  samples: [{ verdict: 'accept' }],
});

/** Only once the wait is over. `target`: the provider's own key, for which the page seals the code. */
export const IDENTITY_EMBEDDED_WALLET_RECOVERY_CODE = defineProcedure({
  ...base,
  name: 'identity.embeddedWallet.recoveryCode',
  kind: 'mutation',
  path: 'embeddedWallet.recoveryCode',
  access: PERSON_WRITES,
  refusals: WALLET_RECOVERY_REFUSALS,
  input: NO_INPUT,
  output: z.object({ target: z.string().max(4000), sentTo: z.string() }),
  samples: [{ verdict: 'accept' }],
});

/** `sealed`: the code and the page's new key. We can't read it; the provider says whether it is right, and then the page alone can use that key. */
export const IDENTITY_EMBEDDED_WALLET_RECOVERY_PROVE = defineProcedure({
  ...base,
  name: 'identity.embeddedWallet.recoveryProve',
  kind: 'mutation',
  path: 'embeddedWallet.recoveryProve',
  access: PERSON_WRITES,
  refusals: WALLET_RECOVERY_REFUSALS,
  input: z.object({ sealed: z.string().min(2).max(4000) }).strict(),
  output: z.object({ proof: z.string().max(8000) }),
  samples: [
    { verdict: 'accept', input: { sealed: '{}' } },
    { verdict: 'refuse', input: { code: '123456789' } },
  ],
});

/** The new passkey stands at the provider. */
export const IDENTITY_EMBEDDED_WALLET_RECOVERY_DONE = defineProcedure({
  ...base,
  name: 'identity.embeddedWallet.recoveryDone',
  kind: 'mutation',
  path: 'embeddedWallet.recoveryDone',
  access: PERSON_WRITES,
  refusals: WALLET_RECOVERY_REFUSALS,
  input: z.object({ credentialId: z.string().regex(/^[A-Za-z0-9_-]{1,1400}$/) }).strict(),
  output: z.object({ passkeys: z.number().int().min(1) }),
  samples: [
    { verdict: 'accept', input: { credentialId: 'TEST-credential' } },
    { verdict: 'refuse', input: {} },
  ],
});
