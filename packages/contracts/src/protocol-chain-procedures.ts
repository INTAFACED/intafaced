import { defineProcedure, NO_INPUT, type Refusals, type RefusalStatus } from './procedure.js';
import {
  ESCROW_AMOUNT_INVALID,
  ESCROW_AUDIT_EXTERNAL,
  ESCROW_DEAL_NOT_FOUND,
  ESCROW_JUDGE_UNSET,
  ESCROW_NOT_DEPLOYED,
  protocolEscrowBuildInputSchema,
  protocolEscrowBuildOutputSchema,
  protocolEscrowDealInputSchema,
  protocolEscrowDealOutputSchema,
  protocolEscrowStatusOutputSchema,
} from './protocol-escrow.js';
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

export const PROTOCOL_ESCROW_STATUS = defineProcedure({
  ...base,
  name: 'protocol.escrow.status',
  path: 'escrow.status',
  access: PROTOCOL,
  refusals: refusals([[ESCROW_AUDIT_EXTERNAL], 'PRECONDITION_FAILED'], [CHAIN, 'SERVICE_UNAVAILABLE']),
  input: NO_INPUT,
  output: protocolEscrowStatusOutputSchema,
  samples: [{ verdict: 'accept' }],
});

export const PROTOCOL_ESCROW_DEAL = defineProcedure({
  ...base,
  name: 'protocol.escrow.deal',
  path: 'escrow.deal',
  access: PROTOCOL,
  refusals: refusals(
    [[ESCROW_AUDIT_EXTERNAL, ESCROW_NOT_DEPLOYED], 'PRECONDITION_FAILED'],
    [[ESCROW_DEAL_NOT_FOUND], 'NOT_FOUND'],
    [CHAIN, 'SERVICE_UNAVAILABLE'],
  ),
  input: protocolEscrowDealInputSchema,
  output: protocolEscrowDealOutputSchema,
  samples: [
    { verdict: 'accept', input: { dealId: '1' } },
    { verdict: 'refuse', input: { dealId: '0' } },
    { verdict: 'refuse', input: {} },
  ],
});

export const PROTOCOL_ESCROW_BUILD = defineProcedure({
  ...base,
  name: 'protocol.escrow.build',
  path: 'escrow.build',
  access: PROTOCOL,
  refusals: refusals(
    [[ESCROW_AUDIT_EXTERNAL, ESCROW_NOT_DEPLOYED, ESCROW_JUDGE_UNSET], 'PRECONDITION_FAILED'],
    [[ESCROW_AMOUNT_INVALID], 'BAD_REQUEST'],
    [CHAIN, 'SERVICE_UNAVAILABLE'],
  ),
  input: protocolEscrowBuildInputSchema,
  output: protocolEscrowBuildOutputSchema,
  samples: [
    { verdict: 'accept', input: { action: 'approve', token: ADDRESS, amount: '1000' } },
    { verdict: 'accept', input: { action: 'release', dealId: '7' } },
    { verdict: 'accept', input: { action: 'rule', dealId: '7', releaseToBuyer: true } },
    { verdict: 'refuse', input: { action: 'rule', dealId: '7' } },
    { verdict: 'refuse', input: { action: 'approve', token: ADDRESS, amount: '0' } },
    { verdict: 'refuse', input: { action: 'withdraw', dealId: '7' } },
  ],
});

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

export const PROTOCOL_CHAIN_PROCEDURES = [
  PROTOCOL_ESCROW_STATUS,
  PROTOCOL_ESCROW_DEAL,
  PROTOCOL_ESCROW_BUILD,

  PROTOCOL_PORTFOLIO_READ,
] as const;
