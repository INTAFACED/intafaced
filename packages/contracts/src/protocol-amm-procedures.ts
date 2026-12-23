import { defineProcedure, NO_INPUT, type Refusals, type RefusalStatus } from './procedure.js';
import { protocolSwapPairsOutputSchema } from './protocol-swap.js';

const JURISDICTION = { caller: 'jurisdiction', module: 'protocol', plane: 'protocol' } as const;
const base = { service: 'svc-protocol', module: 'protocol', transport: 'trpc', access: JURISDICTION } as const;

const refuse = (...groups: Readonly<Record<string, RefusalStatus>>[]): Refusals => Object.freeze(Object.assign({}, ...groups));

const CHAIN = {
  'protocol.chain_unreachable': 'SERVICE_UNAVAILABLE',
  'protocol.contract_not_deployed': 'SERVICE_UNAVAILABLE',
  'protocol.chain_not_configured': 'SERVICE_UNAVAILABLE',
  'protocol.chain_id_mismatch': 'SERVICE_UNAVAILABLE',
} as const;
const FACTORY_UNSET = { 'protocol.amm_factory_unset': 'PRECONDITION_FAILED' } as const;

export const PROTOCOL_AMM_PAIRS = defineProcedure({
  ...base,
  name: 'protocol.amm.pairs',
  kind: 'query',
  path: 'amm.pairs',
  refusals: refuse(FACTORY_UNSET, CHAIN),
  input: NO_INPUT,
  output: protocolSwapPairsOutputSchema,
  samples: [{ verdict: 'accept' }],
});

export const PROTOCOL_AMM_PROCEDURES = [PROTOCOL_AMM_PAIRS] as const;
