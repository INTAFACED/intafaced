import { defineProcedure, NO_INPUT } from './procedure.js';
import {
  navigatorAskInputSchema,
  navigatorAskResultSchema,
  navigatorOnchainBindInputSchema,
  navigatorOnchainAccountInputSchema,
  navigatorOnchainBindingReadSchema,
  navigatorOnchainBindingSchema,
  navigatorOnchainSignerInputSchema,
  navigatorOnchainSignerSchema,
  navigatorOrdersInputSchema,
  navigatorOrdersSchema,
  navigatorTradingSchema,
} from './agents-onchain.js';

const base = { service: 'svc-agents', module: 'agents', transport: 'trpc' } as const;

export const AGENTS_NAVIGATOR_ASK = defineProcedure({
  ...base,
  name: 'agents.navigator.ask',
  kind: 'mutation',
  path: 'navigator.ask',
  access: { caller: 'scope', scope: 'agents:execute', module: 'agents', person: true, ownSession: 'agents.execute_person_only' },
  refusals: {},
  input: navigatorAskInputSchema,
  output: navigatorAskResultSchema,
  samples: [
    { verdict: 'accept', input: { sessionId: '11111111-1111-4111-8111-111111111111', requestId: 'USDC', text: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const AGENTS_NAVIGATOR_ONCHAIN_SIGNER = defineProcedure({
  ...base,
  name: 'agents.navigator.onchain.signer',
  kind: 'query',
  path: 'navigator.onchain.signer',
  access: { caller: 'scope', scope: 'agents:read', module: 'agents' },
  refusals: {},
  input: navigatorOnchainSignerInputSchema,
  output: navigatorOnchainSignerSchema,
  samples: [
    { verdict: 'accept', input: { chainId: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const AGENTS_NAVIGATOR_ONCHAIN_BINDING = defineProcedure({
  ...base,
  name: 'agents.navigator.onchain.binding',
  kind: 'query',
  path: 'navigator.onchain.binding',
  access: { caller: 'scope', scope: 'agents:read', module: 'agents' },
  refusals: {},
  input: navigatorOnchainAccountInputSchema,
  output: navigatorOnchainBindingReadSchema,
  samples: [
    { verdict: 'accept', input: { chainId: 1, account: '0x1111111111111111111111111111111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const AGENTS_NAVIGATOR_ONCHAIN_REVOKE = defineProcedure({
  ...base,
  name: 'agents.navigator.onchain.revoke',
  kind: 'mutation',
  path: 'navigator.onchain.revoke',
  access: { caller: 'scope', scope: 'agents:execute', module: 'agents', person: true, ownSession: 'agents.execute_person_only' },
  refusals: {},
  input: navigatorOnchainAccountInputSchema,
  output: navigatorOnchainBindingSchema,
  samples: [
    { verdict: 'accept', input: { chainId: 1, account: '0x1111111111111111111111111111111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const AGENTS_NAVIGATOR_TRADING = defineProcedure({
  ...base,
  name: 'agents.navigator.trading',
  kind: 'query',
  path: 'navigator.trading',
  access: { caller: 'scope', scope: 'agents:read', module: 'agents' },
  refusals: {},
  input: NO_INPUT,
  output: navigatorTradingSchema,
  samples: [{ verdict: 'accept' }],
});

export const AGENTS_NAVIGATOR_ORDERS = defineProcedure({
  ...base,
  name: 'agents.navigator.orders',
  kind: 'query',
  path: 'navigator.orders',
  access: { caller: 'scope', scope: 'agents:read', module: 'agents' },
  refusals: {},
  input: navigatorOrdersInputSchema,
  output: navigatorOrdersSchema,
  samples: [
    { verdict: 'accept', input: { sessionId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const AGENTS_NAVIGATOR_ONCHAIN_BIND = defineProcedure({
  ...base,
  name: 'agents.navigator.onchain.bind',
  kind: 'mutation',
  path: 'navigator.onchain.bind',
  access: { caller: 'scope', scope: 'agents:execute', module: 'agents', person: true, ownSession: 'agents.execute_person_only' },
  refusals: {},
  input: navigatorOnchainBindInputSchema,
  output: navigatorOnchainBindingSchema,
  samples: [
    {
      verdict: 'accept',
      input: {
        chainId: 84532,
        account: '0x00000000000000000000000000000000000A0019',
        specHash: `0x${'aa'.repeat(32)}`,
        spendLimitWei: '1000000000000000000',
        validUntil: 2000000000,
        targets: ['0x00000000000000000000000000000000000b0019'],
        selectors: ['0x8f2a8b5e'],
      },
    },
    { verdict: 'refuse', input: 42 },
  ],
});
