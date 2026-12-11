import { listPlatformKb, PLATFORM_KB_SPINE, type KbCatalogErrorCode } from './kb-catalog.js';

const KB_KEY_PREFIX = 'support.kb.' as const;

const KB_CATALOG_REFUSE_CODES = [
  'support.kb_invalid',
  'support.kb_vendor_name',
  'support.kb_version_unknown',
] as const satisfies readonly KbCatalogErrorCode[];

export type KbPolicySummary = ReturnType<typeof describeKbPolicy>;

export function describeKbPolicy() {
  const published = listPlatformKb();
  return {
    spineArticleCount: published.length,
    spineIds: published.map((a) => a.id),
    keyPrefix: KB_KEY_PREFIX,
    keysUnderSupportKb: published.every((a) => a.titleKey.startsWith(KB_KEY_PREFIX) && a.bodyKey.startsWith(KB_KEY_PREFIX)),
    vendorNamesForbidden: true as const,
    slaTimingsForbidden: true as const,
    emptyQueryReturnsLatestOnly: true as const,
    inventsRefundAmounts: false as const,
    refuseCodes: KB_CATALOG_REFUSE_CODES,
    platformSpineSize: PLATFORM_KB_SPINE.length,
  };
}
