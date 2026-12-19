import type { FastifyInstance } from 'fastify';
import type { Sql } from 'postgres';
import { AuthError, requireScope } from '@intafaced/auth';
import { parseAmount } from '@intafaced/ledger-client';
import type { EdgeRequest } from '@intafaced/contracts';
import { createEdgeContext } from '@intafaced/contracts/edge';
import type { EdgeTrust } from '../edge-trust.js';
import { REGULAR_FEE_TIER, type OwnerFeeSchedule } from './fee-schedule.js';
import {
  VOLUME_EXCLUSIONS,
  countedVolume,
  programmeSince,
  snapshotInForce,
  snapshotsOf,
  tierOf,
  trialGiving,
  trialsInForce,
} from './fee-tier-store.js';
import { endExpiredPasses, passInForce, passesOf } from './tier-passes.js';
import { nextSnapshotInstant, nextThreshold, tierForVolume, volumeWindow } from './fee-tiers.js';
import { privateRead } from '../route-inventory.js';

const ACCOUNT_FEE_TIER_PATH = '/api/v1/account/fee-tier';

const FEE_TIER_PASS_ROWS = 10;

function tierRates(
  schedule: OwnerFeeSchedule,
  tierIds: readonly string[],
): Array<{ tierId: string; makerBps: number; takerBps: number; takerMultiplier: string | null }> | null {
  if (schedule.published !== true || !schedule.rows || !schedule.defaultPairGroup) return null;
  const group = schedule.defaultPairGroup;
  const row = (tierId: string) => schedule.rows?.find((r) => r.pairGroup === group && r.tierId === tierId) ?? null;
  const regular = row(REGULAR_FEE_TIER);
  if (!regular) return null;
  return [REGULAR_FEE_TIER, ...tierIds].flatMap((tierId) => {
    const r = row(tierId);
    if (!r) return [];
    const multiplier = regular.takerBps > 0 ? (r.takerBps / regular.takerBps).toFixed(4).replace(/\.?0+$/, '') : null;
    return [{ tierId, makerBps: r.makerBps, takerBps: r.takerBps, takerMultiplier: multiplier }];
  });
}

const FEE_TIER_SNAPSHOT_ROWS = 10;

export interface FeeTierRestDeps {
  edgeSecret?: string | undefined;
  edgeTrust?: EdgeTrust;
  serviceName: string;
  sql: Sql;
  scheduleAt(at: Date): Promise<OwnerFeeSchedule>;
  bootSchedule: OwnerFeeSchedule;
  snapshotsRunning: boolean;
  now?: () => Date;
}

export function registerFeeTierRest(app: FastifyInstance, deps: FeeTierRestDeps): void {
  const edgeContext = createEdgeContext({ secret: deps.edgeSecret, ...deps.edgeTrust, serviceName: deps.serviceName });
  const now = deps.now ?? (() => new Date());

  app.get(ACCOUNT_FEE_TIER_PATH, privateRead, async (req, reply) => {
    const edgeReq: EdgeRequest = { headers: req.headers as Record<string, string | string[] | undefined>, id: req.id };
    const principal = edgeContext(edgeReq).principal;
    if (!principal) return reply.code(401).send({ code: 'trade.unauthenticated', message: 'signed principal required' });
    try {
      requireScope(principal, 'trade:read');
    } catch (error) {
      if (error instanceof AuthError) return reply.code(403).send({ code: 'trade.permission_denied', message: error.message });
      throw error;
    }

    const at = now();
    const schedule = await deps.scheduleAt(at);
    if (schedule.published !== true) {
      return reply.code(503).send({ code: 'trade.fee_schedule_blank', message: 'published fee schedule is unavailable' });
    }
    const userId = principal.userId;
    const program = schedule.tierProgram ?? null;
    await endExpiredPasses(deps.sql, at, userId);
    const [inForce, snapshots, trials, pass, passes] = await Promise.all([
      snapshotInForce(deps.sql, userId, at),
      snapshotsOf(deps.sql, userId, FEE_TIER_SNAPSHOT_ROWS),
      trialsInForce(deps.sql, userId, at),
      passInForce(deps.sql, userId, at),
      passesOf(deps.sql, userId, FEE_TIER_PASS_ROWS),
    ]);
    const tier = tierOf(schedule, inForce, trials, pass);
    const trial = inForce?.tierId === tier ? null : trialGiving(tier, trials);
    const source = inForce && inForce.tierId === tier ? inForce : null;
    if (!program) {
      return reply.code(200).send({
        tier: REGULAR_FEE_TIER,
        scheduleVersion: schedule.version,
        program: null,
        volume: null,
        next: null,
        snapshotsRunning: deps.snapshotsRunning,
        nextSnapshotAt: null,
        lastSnapshot: null,
        trial: null,
        pass,
        passes,
        rates: null,
        snapshots,
        excluded: VOLUME_EXCLUSIONS,
      });
    }

    const since = await programmeSince(deps.sql, deps.bootSchedule, at);
    const nextAt = deps.snapshotsRunning ? nextSnapshotInstant(program, since, at) : null;
    const from = volumeWindow(nextAt ?? at).from;
    const counted = await countedVolume(deps.sql, program, userId, from, at);
    const volume = parseAmount(counted.volume);
    return reply.code(200).send({
      tier,
      scheduleVersion: schedule.version,
      program: {
        thresholds: program.thresholds,
        volumeQuotes: program.volumeQuotes,
        snapshotTimeUtc: program.snapshotTimeUtc,
        benefits: program.benefits,
        downgradeGraceDays: null,
        subAccounts: null,
        botsAndCopy: null,
        assets: null,
      },
      volume: {
        amount: counted.volume,
        fills: counted.fills,
        from: from.toISOString(),
        to: at.toISOString(),
        reaches: tierForVolume(program, volume),
      },
      next: nextThreshold(program, volume),
      snapshotsRunning: deps.snapshotsRunning,
      nextSnapshotAt: nextAt?.toISOString() ?? null,
      lastSnapshot: source,
      trial,
      pass,
      passes,
      rates: tierRates(
        schedule,
        program.thresholds.map((threshold) => threshold.tierId),
      ),
      snapshots,
      excluded: VOLUME_EXCLUSIONS,
    });
  });
}
