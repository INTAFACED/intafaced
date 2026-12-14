import { router } from '@intafaced/contracts/trpc';
import type { Sql } from 'postgres';
import { z } from 'zod';
import type { FounderAuthority } from '../founder-authority.js';
import { founderProcedure } from '../namespaces/founder-procedure.js';
import type { MessageCipher } from './cipher.js';
import { travelRuleToTrpcError } from './errors.js';
import {
  assessInputSchema,
  assessmentViewSchema,
  expireResultSchema,
  listInputSchema,
  markInputSchema,
  messageInputSchema,
  messageResultSchema,
  openInputSchema,
  ruleViewSchema,
  setRuleInputSchema,
  setWaitLimitsInputSchema,
  transferDetailSchema,
  transferIdInputSchema,
  transferViewSchema,
  waitLimitsViewSchema,
} from './schemas.js';
import { TravelRuleService, type TravelRuleProvider } from './service.js';
import { founderActorOf as actorOf, makeTrpcWrap } from '../namespaces/trpc-domain-error.js';

export type TravelRuleMountDeps = Omit<TravelRuleRouterDeps, 'founderAuthority'>;

export interface TravelRuleRouterDeps {
  readonly founderAuthority: FounderAuthority;
  readonly sql: Sql;
  readonly cipher?: MessageCipher | null;
  readonly provider?: TravelRuleProvider | null;
  readonly now?: () => Date;
}

const wrap = makeTrpcWrap(travelRuleToTrpcError);

const inlineSchema1 = z.object({}).strict();
const inlineSchema2 = z.array(ruleViewSchema);
const inlineSchema3 = z.object({ withdrawalId: z.string().guid() }).strict();
const inlineSchema4 = z.array(transferDetailSchema);
const inlineSchema5 = z.array(transferViewSchema);

export function createTravelRuleRouter(deps: TravelRuleRouterDeps) {
  const founder = founderProcedure(deps.founderAuthority);
  const service = new TravelRuleService({ sql: deps.sql, cipher: deps.cipher, provider: deps.provider, now: deps.now });
  const none = inlineSchema1;
  return router({
    rules: router({
      list: founder
        .input(none)
        .output(inlineSchema2)
        .query(() => wrap(() => service.listRules())),
      set: founder
        .input(setRuleInputSchema)
        .output(ruleViewSchema)
        .mutation(({ ctx, input }) => wrap(() => service.setRule(actorOf(ctx), input))),
      assess: founder
        .input(assessInputSchema)
        .output(assessmentViewSchema)
        .query(({ input }) => wrap(() => service.assess(input))),
    }),
    waitLimits: router({
      get: founder
        .input(none)
        .output(waitLimitsViewSchema)
        .query(() => wrap(() => service.waitLimits())),
      set: founder
        .input(setWaitLimitsInputSchema)
        .output(waitLimitsViewSchema)
        .mutation(({ ctx, input }) => wrap(() => service.setWaitLimits(actorOf(ctx), input))),
    }),
    transfer: router({
      open: founder
        .input(openInputSchema)
        .output(transferViewSchema)
        .mutation(({ ctx, input }) => wrap(() => service.open(actorOf(ctx), input))),
      get: founder
        .input(transferIdInputSchema)
        .output(transferDetailSchema)
        .query(({ input }) => wrap(() => service.get(input.transferId))),
      listByWithdrawal: founder
        .input(inlineSchema3)
        .output(inlineSchema4)
        .query(({ input }) => wrap(() => service.listByWithdrawal(input.withdrawalId))),
      list: founder
        .input(listInputSchema)
        .output(inlineSchema5)
        .query(({ input }) => wrap(() => service.list(input))),
      mark: founder
        .input(markInputSchema)
        .output(transferViewSchema)
        .mutation(({ ctx, input }) => wrap(() => service.operatorMark(actorOf(ctx), input))),
      submit: founder
        .input(transferIdInputSchema)
        .output(transferViewSchema)
        .mutation(({ ctx, input }) => wrap(() => service.submit(actorOf(ctx), input.transferId))),
      expireDue: founder
        .input(none)
        .output(expireResultSchema)
        .mutation(async ({ ctx }) => wrap(async () => ({ expired: await service.expireDue(actorOf(ctx)) }))),
    }),
    message: router({
      create: founder
        .input(messageInputSchema)
        .output(messageResultSchema)
        .mutation(({ ctx, input }) => wrap(() => service.attachMessage(actorOf(ctx), input))),
    }),
  });
}
