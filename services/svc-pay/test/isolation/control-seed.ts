import { founderChangeHash } from '@intafaced/contracts/founder-change-hash';
import { randomUUID } from 'node:crypto';
import type { Sql } from 'postgres';
import type { Principal } from '@intafaced/auth';
import { ChangeService } from '../../src/control/changes.js';
import { ControlService } from '../../src/control/service.js';
import { teamAccessPorts } from '../../src/control/access.js';
import { MerchantPayoutDestinationStore } from '../../src/merchant-payout-destination.js';
import { applyChange, FOUNDER_1, TEST_GLOBAL_RULE, TEST_TIER } from '../../src/control/control.testkit.js';

export const ISOLATION_TIER = {
  ...TEST_TIER,
  id: 'iso-tier',
  name: 'TEST VALUE isolation tier',
  founderThresholds: [{ assetCode: 'USDT', amount: '1000' }],
};
const SECOND_TIER = { ...ISOLATION_TIER, id: 'iso-tier-2', name: 'TEST VALUE isolation tier 2' };

export interface ControlSeedEntity {
  readonly tag: string;
  readonly userId: string;
  readonly merchantId: string;
  readonly settlementId: string;
}

export interface ControlSeed {
  readonly approvalIds: Readonly<Record<string, string>>;
  readonly founderApprovalId: string;
  readonly founderApprovalHash: string;
  readonly pendingMerchantChangeId: string;
  readonly pendingConfigureId: string;
  readonly pendingMerchantChangeHash: string;
  readonly pendingConfigureHash: string;
  readonly changeMerchantId: string;
  readonly changeMerchantVersion: string;
  readonly pendingLimitRequestId: string;
}

export async function seedControl(
  sql: Sql,
  entities: readonly ControlSeedEntity[],
  makePrincipal: (userId: string) => Principal,
  destination: { railId: string; kind: string; ref: string },
): Promise<ControlSeed> {
  const changes = new ChangeService(sql);
  const control = new ControlService(sql, teamAccessPorts(sql));
  const destinations = new MerchantPayoutDestinationStore(sql);

  await applyChange(changes, sql, { scope: 'tier', change: { kind: 'upsert_tier', tier: ISOLATION_TIER } });
  await applyChange(changes, sql, {
    scope: 'pricing',
    change: { kind: 'set_pricing_layer', layer: 'global', scopeId: null, rules: [TEST_GLOBAL_RULE] },
  });

  const approvalIds: Record<string, string> = {};
  for (const e of entities) {
    await applyChange(changes, sql, {
      scope: 'merchant',
      merchantId: e.merchantId,
      change: { kind: 'set_tier', tierId: ISOLATION_TIER.id, archetypeId: null },
    });
    await destinations.seedVerified({ merchantId: e.merchantId, ...destination });
    const approval = await control.approvals.request(makePrincipal(e.userId), {
      merchantId: e.merchantId,
      settlementId: e.settlementId,
      railId: destination.railId,
    });
    approvalIds[e.tag] = approval.approvalId;
  }

  const target = entities[entities.length - 1]!;
  const rows = await sql<Array<{ id: string; payload_hash: string }>>`
    UPDATE pay.control_payout_approvals
       SET founder_required = true, checker_user_id = ${randomUUID()}, checker_reason = 'isolation seed', checker_decided_at = now()
     WHERE id = ${approvalIds[target.tag]!}
     RETURNING id, payload_hash`;

  const changeMerchant = entities[entities.length - 2]!;
  const versionRows = await sql<Array<{ version: string }>>`
    SELECT version FROM pay.control_merchant_profiles WHERE merchant_id = ${changeMerchant.merchantId}`;
  const changeMerchantVersion = versionRows[0]?.version ?? '0';
  const pendingMerchantChangeId = randomUUID();
  const merchantTarget = {
    scope: 'merchant',
    merchantId: changeMerchant.merchantId,
    change: { kind: 'set_tier', tierId: ISOLATION_TIER.id, archetypeId: 'standard' },
  } as const;
  const merchantSubmit = await changes.submit(FOUNDER_1, {
    requestId: pendingMerchantChangeId,
    target: merchantTarget,
    reason: 'isolation seed',
    expectedVersion: changeMerchantVersion,
  });
  if (merchantSubmit.outcome !== 'pending_second_approval') throw new Error(`seed merchant change ${merchantSubmit.outcome}`);
  const pendingConfigureId = randomUUID();
  const configureTarget = { scope: 'tier', change: { kind: 'upsert_tier', tier: SECOND_TIER } } as const;
  const configureSubmit = await changes.submit(FOUNDER_1, {
    requestId: pendingConfigureId,
    target: configureTarget,
    reason: 'isolation seed',
    expectedVersion: '0',
  });
  if (configureSubmit.outcome !== 'pending_second_approval') throw new Error(`seed tier change ${configureSubmit.outcome}`);

  const askMerchant = entities[0];
  if (!askMerchant) throw new Error('seed limit request needs a merchant');
  const pendingLimitRequestId = randomUUID();
  const asked = await control.requestLimitIncrease(makePrincipal(askMerchant.userId), {
    merchantId: askMerchant.merchantId,
    requestId: pendingLimitRequestId,
    caps: [{ kind: 'per_payment', assetCode: 'USDT', limit: '10' }],
    reason: 'isolation seed ask',
  });
  if (asked.outcome !== 'stored') throw new Error(`seed limit request ${asked.outcome}`);

  return {
    approvalIds,
    founderApprovalId: rows[0]!.id,
    founderApprovalHash: rows[0]!.payload_hash,
    pendingMerchantChangeId,
    pendingConfigureId,
    pendingMerchantChangeHash: founderChangeHash(merchantTarget, changeMerchantVersion),
    pendingConfigureHash: founderChangeHash(configureTarget, '0'),
    changeMerchantId: changeMerchant.merchantId,
    changeMerchantVersion,
    pendingLimitRequestId,
  };
}
