import { router } from '@intafaced/contracts/trpc';
import { z } from 'zod';
import type { founderProcedure } from '../../namespaces/founder-procedure.js';
import { custodyUtxoToTrpcError } from './errors.js';
import {
  consolidateInputSchema,
  consolidationViewSchema,
  dueInputSchema,
  dueViewSchema,
  triggerKeyInputSchema,
  triggerSetInputSchema,
  triggerViewSchema,
  utxoLabelInputSchema,
  utxoListInputSchema,
  utxoViewSchema,
} from './schemas.js';
import type { CustodyUtxoService } from './service.js';
import { makeTrpcWrap } from '../../namespaces/trpc-domain-error.js';

const wrap = makeTrpcWrap(custodyUtxoToTrpcError);

const inlineSchema1 = z.array(utxoViewSchema);
const inlineSchema2 = z.object({ walletId: z.string().guid(), limit: z.number().int().min(1).max(200) }).strict();
const inlineSchema3 = z.array(consolidationViewSchema);

export function createCustodyUtxoRouters(
  founder: ReturnType<typeof founderProcedure>,
  service: CustodyUtxoService,
  actorOf: (ctx: unknown) => string,
) {
  return {
    utxo: router({
      list: founder
        .input(utxoListInputSchema)
        .output(inlineSchema1)
        .query(({ input }) => wrap(() => service.list(input))),
      label: founder
        .input(utxoLabelInputSchema)
        .output(utxoViewSchema)
        .mutation(({ ctx, input }) => wrap(() => service.label(actorOf(ctx), input))),
      triggers: founder
        .input(triggerKeyInputSchema)
        .output(triggerViewSchema)
        .query(({ input }) => wrap(() => service.triggers(input.networkId))),
      setTriggers: founder
        .input(triggerSetInputSchema)
        .output(triggerViewSchema)
        .mutation(({ ctx, input }) => wrap(() => service.setTriggers(actorOf(ctx), input))),
      due: founder
        .input(dueInputSchema)
        .output(dueViewSchema)
        .query(({ input }) => wrap(() => service.due(input.walletId))),
      consolidate: founder
        .input(consolidateInputSchema)
        .output(consolidationViewSchema)
        .mutation(({ ctx, input }) => wrap(() => service.consolidate(actorOf(ctx), input))),
      consolidations: founder
        .input(inlineSchema2)
        .output(inlineSchema3)
        .query(({ input }) => wrap(() => service.listConsolidations(input.walletId, input.limit))),
    }),
  };
}
