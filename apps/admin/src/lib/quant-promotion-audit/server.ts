import 'server-only';
import { quantPromotionAuditSchema, type QuantPromotionAudit } from '@intafaced/contracts';
import { parseWith, type FounderCallContext, partFrom, type Part, type PartLabels, founderRecordRead } from '@/lib/desk';
import { QUANT_OPS_LIFECYCLE_AUDIT } from '@intafaced/contracts/quant-ops-procedures';

const QUANT: PartLabels = {
  service: 'svc-quant',
  forbiddenMessage: 'svc-quant did not accept your founder session for the promotion audit (it needs admin:read with module quant).',
};

const readAudit = parseWith(quantPromotionAuditSchema);

export async function loadPromotionAudit(ctx: FounderCallContext): Promise<Part<QuantPromotionAudit>> {
  return partFrom(await founderRecordRead(ctx, QUANT_OPS_LIFECYCLE_AUDIT, undefined, readAudit), (d) => d, QUANT);
}
