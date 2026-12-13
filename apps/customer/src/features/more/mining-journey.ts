import { z } from 'zod';

export const miningHealth = z.object({
  ok: z.literal(true),
  service: z.literal('svc-mining-pool'),
  ledger: z.object({ status: z.enum(['absent', 'configured']), code: z.string() }),
  pg: z.object({ status: z.enum(['absent', 'configured']), code: z.string() }),
  jobs: z.array(z.string()),
});
export type MiningHealth = z.infer<typeof miningHealth>;

export type PoolVerdict = 'unreachable' | 'incomplete' | 'configured_no_jobs' | 'configured';

export function poolVerdict(health: MiningHealth | null): PoolVerdict {
  if (!health) return 'unreachable';
  if (health.ledger.status !== 'configured' || health.pg.status !== 'configured') return 'incomplete';
  return health.jobs.length ? 'configured' : 'configured_no_jobs';
}

type MiningStepId = 'worker' | 'shares' | 'window' | 'payout';
export type MiningStep = { id: MiningStepId; access: 'refused' | 'read'; dependency: 'none' | 'ledger' | 'store' | 'job' };

export const MINING_STEPS: readonly MiningStep[] = [
  { id: 'worker', access: 'refused', dependency: 'none' },
  { id: 'shares', access: 'read', dependency: 'store' },
  { id: 'window', access: 'read', dependency: 'store' },
  { id: 'payout', access: 'read', dependency: 'ledger' },
];

export function dependencyReading(health: MiningHealth | null, step: MiningStep): 'unknown' | 'absent' | 'configured' | 'none' {
  if (step.dependency === 'none') return 'none';
  if (!health) return 'unknown';
  if (step.dependency === 'job') return health.jobs.length ? 'configured' : 'absent';
  return (step.dependency === 'ledger' ? health.ledger : health.pg).status;
}
