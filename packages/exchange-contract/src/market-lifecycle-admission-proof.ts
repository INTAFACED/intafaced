import { createHash } from 'node:crypto';
import { z } from 'zod';
import { marketStateSnapshotSchema, type MarketAction, type MarketStateSnapshot } from './market-lifecycle.js';

const MARKET_LIFECYCLE_ADMISSION_ACTIONS = ['PLACE', 'PLACE_POST_ONLY', 'AMEND'] as const;
const marketLifecycleAdmissionActionSchema = z.enum(MARKET_LIFECYCLE_ADMISSION_ACTIONS);

export const marketLifecycleAdmissionProofSchema = z
  .object({
    action: marketLifecycleAdmissionActionSchema,
    decision: z.literal('ELIGIBLE'),
    checkedAt: z.string().datetime({ offset: true }),
    snapshotId: z.string().regex(/^trade\.lifecycle\.snapshot:[a-f0-9]{64}$/),
    transitionId: z.string().min(1),
    evidenceRefs: z.array(z.string().min(1)),
    snapshot: marketStateSnapshotSchema,
  })
  .superRefine((proof, context) => {
    if (!proof.snapshot.allowedActions.includes(proof.action)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['action'], message: 'action must be allowed by the exact snapshot' });
    }
    if (proof.checkedAt !== proof.snapshot.observedAt) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['checkedAt'], message: 'checkedAt must bind to snapshot observedAt' });
    }
    if (proof.transitionId !== proof.snapshot.transitionId) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['transitionId'], message: 'transitionId must match snapshot' });
    }
    if (JSON.stringify(proof.evidenceRefs) !== JSON.stringify(proof.snapshot.evidenceRefs)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['evidenceRefs'], message: 'evidenceRefs must match snapshot' });
    }
    const snapshot = marketStateSnapshotSchema.safeParse(proof.snapshot);
    if (snapshot.success && snapshotIdOfParsed(snapshot.data) !== proof.snapshotId) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['snapshotId'], message: 'snapshotId must hash the exact snapshot' });
    }
  });

export type MarketLifecycleAdmissionProof = z.infer<typeof marketLifecycleAdmissionProofSchema>;

function freezeDeep<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) freezeDeep(child);
    Object.freeze(value);
  }
  return value;
}

export function snapshotIdFor(snapshot: MarketStateSnapshot): string {
  return snapshotIdOfParsed(marketStateSnapshotSchema.parse(snapshot));
}

function snapshotIdOfParsed(parsed: MarketStateSnapshot): string {
  return `trade.lifecycle.snapshot:${createHash('sha256').update(JSON.stringify(parsed)).digest('hex')}`;
}

export const marketLifecycleSnapshotId = snapshotIdFor;

export function createMarketLifecycleAdmissionProof(
  snapshot: MarketStateSnapshot,
  action: MarketAction,
  checkedAt = snapshot.observedAt,
): MarketLifecycleAdmissionProof {
  const parsedSnapshot = marketStateSnapshotSchema.parse(snapshot);
  const proof = marketLifecycleAdmissionProofSchema.parse({
    action,
    decision: 'ELIGIBLE',
    checkedAt,
    snapshotId: snapshotIdFor(parsedSnapshot),
    transitionId: parsedSnapshot.transitionId,
    evidenceRefs: [...parsedSnapshot.evidenceRefs],
    snapshot: parsedSnapshot,
  });
  return freezeDeep(proof);
}

export const createLifecycleAdmissionProof = createMarketLifecycleAdmissionProof;
