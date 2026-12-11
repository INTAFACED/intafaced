import { z } from 'zod';

export const API_VERSION_HEADER = 'intafaced-version';
export const API_VERSION_SOURCE_HEADER = 'intafaced-version-source';
export const API_ADVISORIES_HEADER = 'intafaced-advisories';

export const API_VERSIONS = ['2026-11-20'] as const;
export type ApiVersion = (typeof API_VERSIONS)[number];
export const LATEST_API_VERSION: ApiVersion = API_VERSIONS.at(-1) ?? API_VERSIONS[0];
export const apiVersionSchema = z.enum(API_VERSIONS);

export type ApiVersionSource = 'header' | 'account';

export const API_VERSION_UNSET = 'version.unset';
export const API_VERSION_UNKNOWN = 'version.unknown';
export const API_VERSION_REFUSALS = [API_VERSION_UNSET, API_VERSION_UNKNOWN] as const;
export type ApiVersionRefusal = (typeof API_VERSION_REFUSALS)[number];

export function parseApiVersion(value: unknown): ApiVersion | null {
  const parsed = apiVersionSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export interface ApiDeprecation {
  readonly id: string;
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly path: string;
  readonly in: 'body';
  readonly field: string;
  readonly replacement: string;
  readonly deprecatedIn: ApiVersion;
  readonly sunset: string | null;
  readonly changelog: string;
}

export const API_DEPRECATIONS: readonly ApiDeprecation[] = [
  {
    id: 'orders.stopPx',
    method: 'POST',
    path: '/api/v1/orders',
    in: 'body',
    field: 'stopPx',
    replacement: 'stopPrice',
    deprecatedIn: '2026-11-20',
    sunset: null,
    changelog: '/developers/changelog',
  },
];

/** External: The RFC 9745 `Deprecation` value: `@` and the unix seconds of the version's date at 00:00 UTC. */
export function deprecationHeaderValue(version: ApiVersion): string {
  return `@${Date.parse(`${version}T00:00:00Z`) / 1000}`;
}
