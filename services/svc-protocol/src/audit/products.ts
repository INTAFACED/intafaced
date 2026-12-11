import { PROTOCOL_AUDIT_PRODUCTS, type ProtocolAuditProducts } from '@intafaced/contracts/protocol-blockers';
import type { AuditRecord } from './pipeline.js';
import { evaluateExternalClaim, loadExternalClaims, loadInternalPackageRecords, type ExternalClaim } from './registry.js';

function productAudits(
  checked: readonly { claim: ExternalClaim; record: AuditRecord | null }[],
  internal: readonly AuditRecord[],
): ProtocolAuditProducts {
  const products = PROTOCOL_AUDIT_PRODUCTS.map((product) => {
    const hit = checked.find(({ claim, record }) => claim.products?.includes(product) && record?.audited === true)?.claim;
    return {
      product,
      external: hit
        ? {
            id: hit.id,
            packagePath: hit.packagePath,
            signedBy: hit.signedBy,
            signedAt: hit.signedAt,
            scope: hit.scope ?? null,
            reportUrl: hit.reportUrl ?? null,
          }
        : null,
    };
  });
  return { products, internal: internal.map((record) => ({ id: record.id, packagePath: record.packagePath })) };
}

let cached: ProtocolAuditProducts | null = null;
export function loadProductAudits(root?: string): ProtocolAuditProducts {
  if (root === undefined && cached) return cached;
  const checked = loadExternalClaims(root).map((claim) => ({ claim, record: evaluateExternalClaim(claim, root) }));
  const rows = productAudits(checked, loadInternalPackageRecords(root));
  if (root === undefined) cached = rows;
  return rows;
}
