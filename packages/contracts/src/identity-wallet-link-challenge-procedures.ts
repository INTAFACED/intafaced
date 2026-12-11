import { defineProcedure } from './procedure.js';
import { walletChallengeInput, walletChallengeOutput } from './identity-call-schemas.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const IDENTITY_WALLET_LINK_CHALLENGE = defineProcedure({
  ...base,
  name: 'identity.walletLinkChallenge',
  kind: 'mutation',
  path: 'walletLinkChallenge',
  access: { caller: 'scope', scope: 'identity:write' },
  refusals: {},
  input: walletChallengeInput,
  output: walletChallengeOutput,
  samples: [
    { verdict: 'accept', input: { address: 'USDC', chainId: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});
