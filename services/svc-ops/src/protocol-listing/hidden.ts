import { TRPCError } from '@trpc/server';
import type { Sql } from 'postgres';
import { protocolOpsHiddenOutputSchema } from '@intafaced/contracts/protocol-ops';
import { publicProcedure, router } from '@intafaced/contracts/trpc';
import { OPS_PROTOCOL_LISTING_STORAGE_UNCONFIGURED } from '../codes.js';

/** The pools and markets the founders hid. svc-dex reads this list before each quote and quotes none of them. */
export interface HiddenListings {
  list(): Promise<{ readonly pools: readonly string[]; readonly markets: readonly string[] }>;
}

export function createPgHiddenListings(sql: Sql): HiddenListings {
  return {
    async list() {
      const rows = await sql<
        { kind: 'pool' | 'market'; target_id: string }[]
      >`SELECT kind,target_id FROM ops.protocol_listing_overrides WHERE state='hidden' ORDER BY target_id`;
      const of = (kind: 'pool' | 'market') => rows.filter((row) => row.kind === kind).map((row) => row.target_id);
      return { pools: of('pool'), markets: of('market') };
    },
  };
}

export function createProtocolListingRouter(listings: HiddenListings | undefined, now: () => string) {
  return router({
    hidden: publicProcedure.output(protocolOpsHiddenOutputSchema).query(async () => {
      if (!listings) {
        throw new TRPCError({
          code: 'PRECONDITION_FAILED',
          message: `${OPS_PROTOCOL_LISTING_STORAGE_UNCONFIGURED} — No durable storage is configured for protocol listing decisions. Nothing was read or saved, and no list is claimed to be empty.`,
        });
      }
      const { pools, markets } = await listings.list();
      return {
        asOf: now(),
        pools: pools.map((id) => {
          const [chain, address] = id.split(':');
          return { chainId: Number(chain), poolAddress: address ?? '' };
        }),
        markets: markets.map((symbol) => ({ symbol })),
      };
    }),
  });
}
