import { router } from '@intafaced/contracts/trpc';
import type { Sql } from 'postgres';
import { z } from 'zod';
import type { FounderAuthority } from '../founder-authority.js';
import { founderProcedure } from '../namespaces/founder-procedure.js';
import { custodyToTrpcError } from './errors.js';
import {
  accountKeyInputSchema,
  accountViewSchema,
  entityCreateInputSchema,
  entityListInputSchema,
  entityViewSchema,
  ownerLookupSchema,
  vaultCreateInputSchema,
  vaultListInputSchema,
  vaultReconciliationInputSchema,
  vaultRenameInputSchema,
  vaultViewSchema,
  vaultVisibilityInputSchema,
  walletAddInputSchema,
  walletGetInputSchema,
  walletListInputSchema,
  walletLookupInputSchema,
  walletTypeViewSchema,
  walletViewSchema,
} from './schemas.js';
import { createCustodyApprovalRouters } from './approvals/router.js';
import { CustodyApprovalService, type TaskExecutor } from './approvals/service.js';
import { createCustodyStuckRouters } from './stuck/router.js';
import { CustodyStuckService, type DroppedReverser, type NonceChain, type TxReplacer, type WithdrawalCanceller } from './stuck/service.js';
import { createCustodyTxRouters } from './tx/router.js';
import { CustodyTxService, type TxChainReader } from './tx/service.js';
import { createCustodyFeesRouters } from './fees/router.js';
import { createCustodyPolicyRouters } from './policy/router.js';
import { CustodyPolicyService } from './policy/service.js';
import { createCustodySweepRouters } from './sweeps/router.js';
import { CustodySweepService, SWEEP_POLICY_KIND, type SweepBroadcaster } from './sweeps/service.js';
import { policyScopeApplier } from './approvals/policy-scope.js';
import { CustodyFeesService, type FeeEstimator } from './fees/service.js';
import { CustodyService } from './service.js';
import { createCustodyUtxoRouters } from './utxo/router.js';
import { CustodyUtxoService, type UtxoNode } from './utxo/service.js';
import { founderActorOf as actorOf, makeTrpcWrap } from '../namespaces/trpc-domain-error.js';

export type CustodyMountDeps = Omit<CustodyRouterDeps, 'founderAuthority'>;

export interface CustodyRouterDeps {
  readonly founderAuthority: FounderAuthority;
  readonly sql: Sql;
  readonly feeEstimator?: FeeEstimator;
  readonly utxoNode?: UtxoNode;
  readonly sweepBroadcaster?: SweepBroadcaster;
  readonly sweepStaleAfterSeconds?: number | null;
  readonly chainReader?: TxChainReader;
  readonly txReplacer?: TxReplacer;
  readonly nonceChain?: NonceChain;
  readonly withdrawalCanceller?: WithdrawalCanceller;
  readonly droppedReverser?: DroppedReverser;
  readonly transactionExecutor?: TaskExecutor;
  readonly configAppliers?: ConstructorParameters<typeof CustodyApprovalService>[0]['configAppliers'];
}

const wrap = makeTrpcWrap(custodyToTrpcError);

const inlineSchema1 = z.object({}).strict().optional();
const inlineSchema2 = z.array(walletTypeViewSchema);
const inlineSchema3 = z.array(entityViewSchema);
const inlineSchema4 = z.array(accountViewSchema);
const inlineSchema5 = z.array(vaultViewSchema);
const inlineSchema6 = z.array(vaultViewSchema);
const inlineSchema7 = z.array(walletViewSchema);

export function createCustodyRouter(deps: CustodyRouterDeps) {
  const founder = founderProcedure(deps.founderAuthority);
  const policyService = new CustodyPolicyService({ sql: deps.sql });
  const sweepService = new CustodySweepService({
    sql: deps.sql,
    broadcaster: deps.sweepBroadcaster,
    staleAfterSeconds: deps.sweepStaleAfterSeconds ?? null,
  });
  const service = new CustodyService({ sql: deps.sql });
  const feeRouters = createCustodyFeesRouters(founder, new CustodyFeesService({ sql: deps.sql, estimator: deps.feeEstimator }), actorOf);
  const utxoRouters = createCustodyUtxoRouters(
    founder,
    new CustodyUtxoService({ sql: deps.sql, node: deps.utxoNode, estimator: deps.feeEstimator }),
    actorOf,
  );
  const policyRouters = createCustodyPolicyRouters(founder, policyService, actorOf);
  const sweepRouters = createCustodySweepRouters(founder, sweepService, actorOf);
  const txRouters = createCustodyTxRouters(founder, new CustodyTxService({ sql: deps.sql, chain: deps.chainReader }), actorOf);
  const stuckRouters = createCustodyStuckRouters(
    founder,
    new CustodyStuckService({
      sql: deps.sql,
      replacer: deps.txReplacer,
      chain: deps.nonceChain,
      canceller: deps.withdrawalCanceller,
      reverser: deps.droppedReverser,
    }),
    actorOf,
  );
  const approvalRouters = createCustodyApprovalRouters(
    founder,
    new CustodyApprovalService({
      sql: deps.sql,
      transactionExecutor: deps.transactionExecutor,
      configAppliers: {
        ...deps.configAppliers,
        policy: async (task) => {
          if (task.payload.kind === undefined) return policyService.publishApplier(task);
          return policyScopeApplier({ [SWEEP_POLICY_KIND]: sweepService.policyApplier })(task);
        },
      },
    }),
    actorOf,
  );
  return router({
    ...approvalRouters,
    ...feeRouters,
    ...policyRouters,
    ...sweepRouters,
    ...utxoRouters,
    ...txRouters,
    ...stuckRouters,
    walletTypes: router({
      list: founder
        .input(inlineSchema1)
        .output(inlineSchema2)
        .query(() => wrap(() => service.walletTypes())),
    }),
    entities: router({
      create: founder
        .input(entityCreateInputSchema)
        .output(entityViewSchema)
        .mutation(({ ctx, input }) => wrap(() => service.createEntity(actorOf(ctx), input))),
      list: founder
        .input(entityListInputSchema)
        .output(inlineSchema3)
        .query(({ input }) => wrap(() => service.listEntities(input))),
    }),
    accounts: router({
      list: founder
        .input(entityListInputSchema)
        .output(inlineSchema4)
        .query(({ input }) => wrap(() => service.listAccounts(input))),
      get: founder
        .input(accountKeyInputSchema)
        .output(accountViewSchema)
        .query(({ input }) => wrap(() => service.getAccount(input.entityId))),
    }),
    vaults: router({
      create: founder
        .input(vaultCreateInputSchema)
        .output(vaultViewSchema)
        .mutation(({ ctx, input }) => wrap(() => service.createVault(actorOf(ctx), input))),
      rename: founder
        .input(vaultRenameInputSchema)
        .output(vaultViewSchema)
        .mutation(({ ctx, input }) => wrap(() => service.renameVault(actorOf(ctx), input.vaultId, input.name, input.expectedVersion))),
      setVisibility: founder
        .input(vaultVisibilityInputSchema)
        .output(vaultViewSchema)
        .mutation(({ ctx, input }) => wrap(() => service.setVaultHidden(actorOf(ctx), input.vaultId, input.hidden, input.expectedVersion))),
      list: founder
        .input(vaultListInputSchema)
        .output(inlineSchema5)
        .query(({ input }) => wrap(() => service.listVaults(input.entityId, input.visibility, input.limit, input.after))),
      reconciliation: founder
        .input(vaultReconciliationInputSchema)
        .output(inlineSchema6)
        .query(({ input }) => wrap(() => service.reconciliationVaults(input.limit, input.after))),
    }),
    wallets: router({
      add: founder
        .input(walletAddInputSchema)
        .output(walletViewSchema)
        .mutation(({ ctx, input }) => wrap(() => service.addWallet(actorOf(ctx), input.vaultId, input.networkId, input.assetCode))),
      list: founder
        .input(walletListInputSchema)
        .output(inlineSchema7)
        .query(({ input }) => wrap(() => service.listWallets(input.vaultId, input.limit, input.after))),
      get: founder
        .input(walletGetInputSchema)
        .output(walletViewSchema)
        .query(({ input }) => wrap(() => service.getWallet(input.walletId))),
      lookupByAddress: founder
        .input(walletLookupInputSchema)
        .output(ownerLookupSchema)
        .query(({ input }) => wrap(() => service.lookupByAddress(input.networkId, input.address))),
    }),
  });
}
