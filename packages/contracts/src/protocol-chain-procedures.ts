import { defineProcedure, NO_INPUT, type Refusals, type RefusalStatus } from './procedure.js';
import { protocolPortfolioInputSchema, protocolPortfolioOutputSchema } from './protocol-portfolio.js';
import { PRICE_SETTINGS_UNSET } from './protocol-swap.js';
import { TOKEN_UNSUPPORTED, TOKENS_READ_TOO_LARGE } from './protocol-tokens.js';

const base = { service: 'svc-protocol', module: 'protocol', transport: 'trpc', kind: 'query' } as const;
const PROTOCOL = { caller: 'jurisdiction', module: 'protocol', plane: 'protocol' } as const;

const CHAIN = [
  'protocol.chain_not_configured',
  'protocol.chain_unreachable',
  'protocol.contract_not_deployed',
  'protocol.chain_id_mismatch',
] as const;
const AMM_FACTORY_UNSET = 'protocol.amm_factory_unset';

const refusals = (...groups: (readonly [readonly string[], RefusalStatus])[]): Refusals =>
  Object.freeze(Object.fromEntries(groups.flatMap(([codes, status]) => codes.map((c) => [c, status] as const))));

const ADDRESS = '0x00000000000000000000000000000000000000a1';
const NOT_ADDRESS = '';

export const PROTOCOL_PORTFOLIO_READ = defineProcedure({
  ...base,
  name: 'protocol.portfolio.read',
  path: 'portfolio.read',
  access: PROTOCOL,
  refusals: refusals(
    [[PRICE_SETTINGS_UNSET, AMM_FACTORY_UNSET, TOKEN_UNSUPPORTED, TOKENS_READ_TOO_LARGE], 'PRECONDITION_FAILED'],
    [CHAIN, 'SERVICE_UNAVAILABLE'],
  ),
  input: protocolPortfolioInputSchema,
  output: protocolPortfolioOutputSchema,
  samples: [
    { verdict: 'accept', input: { address: ADDRESS } },
    { verdict: 'refuse', input: { address: NOT_ADDRESS } },
  ],
});
