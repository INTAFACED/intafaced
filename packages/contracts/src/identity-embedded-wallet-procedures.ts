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
