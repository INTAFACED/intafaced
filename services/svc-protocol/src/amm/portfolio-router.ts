import type { Address } from 'viem';
import { PRICE_SETTINGS_UNSET } from '@intafaced/contracts/protocol-swap';
import { router, TRPCError } from '@intafaced/contracts/trpc';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { PROTOCOL_PORTFOLIO_READ } from '@intafaced/contracts/protocol-chain-procedures';
import { isZeroAddress } from '../chain/availability.js';
import { protocolRefusal } from '../refusal.js';
import { readPortfolio, type PortfolioChain } from './portfolio.js';
import type { PriceSetting } from './prices.js';
import { TokensReadError } from './tokens.js';

export interface PortfolioRouterDeps {
  chain: PortfolioChain;
  factory: () => Address;
  priceSetting: () => PriceSetting | null;
  toTrpcError: (err: unknown) => TRPCError;
}

export function createPortfolioRouter(deps: PortfolioRouterDeps) {
  return router({
    read: mountRecord(
      PROTOCOL_PORTFOLIO_READ,
      async ({ input }) => {
        const setting = deps.priceSetting();
        if (!setting)
          throw new TRPCError({
            code: 'PRECONDITION_FAILED',
            message: `${PRICE_SETTINGS_UNSET}: PROTOCOL_PRICE_USD_TOKENS and PROTOCOL_PRICE_MIN_RESERVE_USD are owner settings; no value is stated until they are set.`,
          });
        const factory = deps.factory();
        if (isZeroAddress(factory))
          throw new TRPCError({
            code: 'PRECONDITION_FAILED',
            message: 'protocol.amm_factory_unset: AMM factory is not configured (PROTOCOL_AMM_FACTORY_ADDRESS).',
          });
        try {
          return await readPortfolio({ chain: deps.chain, factory, setting }, input.address as Address);
        } catch (err) {
          if (err instanceof TokensReadError) throw new TRPCError({ code: 'PRECONDITION_FAILED', message: err.message, cause: err });
          throw deps.toTrpcError(err);
        }
      },
      protocolRefusal,
    ),
  });
}
