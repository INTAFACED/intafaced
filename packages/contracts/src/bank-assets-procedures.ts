import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { ASSET_ACTIONS, ASSET_STATES, REGISTRY_ASSET_KINDS } from './bank-call-schemas.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;

export const BANK_ASSETS_LIST = defineProcedure({
  ...base,
  name: 'bank.assets.list',
  kind: 'query',
  path: 'assets.list',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({
    assets: z.array(
      z
        .object({
          assetId: assetIdSchema,
          kind: z.enum(REGISTRY_ASSET_KINDS),
          precision: z.number().int().nonnegative(),
          networks: z.array(
            z
              .object({
                networkId: z.string(),
                label: z.string(),
                contract: z.string().nullable(),
                links: z.array(z.object({ label: z.string(), url: z.string() }).strict()),
              })
              .strict(),
          ),
          defaultNetworkId: z.string().nullable(),
          allowedActions: z.array(z.enum(ASSET_ACTIONS)),
          state: z.enum(ASSET_STATES),
        })
        .strict(),
    ),
  }),
  samples: [{ verdict: 'accept' }],
});
