import { UNRESOLVED_REGION, isRegionResolved } from '@intafaced/config';

export type RegionSource = 'default' | 'trusted_header' | 'unresolved' | 'header_ignored_no_trust';

export const EDGE_REGION_UNTRUSTED = 'edge.region_untrusted' as const;

export type RequestRegionResolution = {
  readonly region: string;
  readonly regionResolved: boolean;
  readonly source: RegionSource;
  readonly headerName: string | null;
  readonly note: string;
  readonly refuseCode: typeof EDGE_REGION_UNTRUSTED | null;
};

function normalizeRegionCode(raw: string | undefined | null): string | null {
  if (raw == null) return null;
  const v = raw.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(v)) return null;
  if (v === UNRESOLVED_REGION) return null;
  return v;
}

function headerValue(headers: Record<string, string | string[] | undefined>, name: string): string | undefined {
  const key = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() !== key) continue;
    if (Array.isArray(v)) return v[0];
    return v;
  }
  return undefined;
}

export function resolveRequestRegion(input: {
  readonly defaultRegion: string;
  readonly trustProxy: boolean;
  readonly geoHeaderName?: string | null;
  readonly headers?: Record<string, string | string[] | undefined>;
}): RequestRegionResolution {
  const defaultRegion = (input.defaultRegion.trim().toUpperCase() || UNRESOLVED_REGION).slice(0, 2);
  const headerNameRaw = input.geoHeaderName?.trim() ?? '';
  const headerName = headerNameRaw.length > 0 ? headerNameRaw : null;

  if (!headerName) {
    return {
      region: defaultRegion,
      regionResolved: isRegionResolved(defaultRegion),
      source: 'default',
      headerName: null,
      refuseCode: null,
      note:
        'region: DEFAULT_REGION only — no EDGE_GEO_COUNTRY_HEADER. ' +
        'Per-request geo is residual until a trusted upstream header is named (socket.geo-region-resolution).',
    };
  }

  if (!input.trustProxy) {
    return {
      region: UNRESOLVED_REGION,
      regionResolved: false,
      source: 'header_ignored_no_trust',
      headerName,
      refuseCode: EDGE_REGION_UNTRUSTED,
      note:
        `region: EDGE_GEO_COUNTRY_HEADER=${headerName} is set but the peer is not trusted by EDGE_TRUST_PROXY — ` +
        `${EDGE_REGION_UNTRUSTED}. Set EDGE_TRUST_PROXY to the reverse-proxy hop first.`,
    };
  }

  const raw = headerValue(input.headers ?? {}, headerName);
  const fromHeader = normalizeRegionCode(raw);
  if (!fromHeader) {
    return {
      region: UNRESOLVED_REGION,
      regionResolved: false,
      source: 'unresolved',
      headerName,
      refuseCode: EDGE_REGION_UNTRUSTED,
      note: `region: trusted header "${headerName}" missing or invalid — ${EDGE_REGION_UNTRUSTED}. Caller cannot set region.`,
    };
  }

  return {
    region: fromHeader,
    regionResolved: true,
    source: 'trusted_header',
    headerName,
    refuseCode: null,
    note: `region: ${fromHeader} from trusted header ${headerName}.`,
  };
}

export function regionResolutionStatusLine(r: RequestRegionResolution): string {
  return `region=${r.region} resolved=${r.regionResolved ? 1 : 0} source=${r.source}`;
}
