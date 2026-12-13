import 'server-only';
import type { ActionApproval } from '@intafaced/contracts';
import { edgeCall, trpcSpec, type TradeCtx } from './edge';
import { parseApproval } from './approvals-parse';
import type { Outcome } from './outcome';
import {
  MM_SEED_ACTION_TYPE,
  MM_SEED_POLICY_VERSION,
  MM_SEED_TARGET_SERVICE,
  parseSeedConfigRow,
  parseSeedConfigs,
  seedConfigPayloadHash,
  type SeedConfigBody,
  type SeedConfigRow,
} from './seeding-model';

export function readSeedConfigs(ctx: TradeCtx): Promise<Outcome<readonly SeedConfigRow[]>> {
  return edgeCall(ctx, trpcSpec('trade', 'admin.marketMaker.seedConfigs', 'query', undefined, parseSeedConfigs));
}

export function proposeSeedConfig(ctx: TradeCtx, body: SeedConfigBody): Promise<Outcome<ActionApproval>> {
  return edgeCall(
    ctx,
    trpcSpec(
      'identity',
      'actionApproval.propose',
      'mutation',
      {
        actionType: MM_SEED_ACTION_TYPE,
        targetService: MM_SEED_TARGET_SERVICE,
        targetId: body.market,
        expectedVersion: body.expectedVersion,
        payloadHash: seedConfigPayloadHash(body),
        policyVersion: MM_SEED_POLICY_VERSION,
      },
      parseApproval,
    ),
  );
}

export function writeSeedConfig(
  ctx: TradeCtx,
  body: SeedConfigBody & { readonly approvalId: string; readonly clientRequestId: string },
): Promise<Outcome<SeedConfigRow>> {
  return edgeCall(ctx, trpcSpec('trade', 'admin.marketMaker.setSeedConfig', 'mutation', body, parseSeedConfigRow));
}
