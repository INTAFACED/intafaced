import {
  API_ADVISORIES_HEADER,
  API_DEPRECATIONS,
  API_VERSION_HEADER,
  API_VERSION_SOURCE_HEADER,
  API_VERSION_UNKNOWN,
  API_VERSION_UNSET,
  API_VERSIONS,
  deprecationHeaderValue,
  parseApiVersion,
  type ApiDeprecation,
  type ApiVersion,
  type ApiVersionRefusal,
  type ApiVersionSource,
} from '@intafaced/contracts/api-versions';

export const API_VERSION_REPLY_HEADERS = [
  API_VERSION_HEADER,
  API_VERSION_SOURCE_HEADER,
  API_ADVISORIES_HEADER,
  'deprecation',
  'link',
] as const;

export type VersionDecision =
  | { readonly kind: 'none' }
  | { readonly kind: 'apply'; readonly version: ApiVersion; readonly source: ApiVersionSource }
  | { readonly kind: 'refuse'; readonly status: 400; readonly code: ApiVersionRefusal; readonly message: string };

const isVersioned = (pathname: string) => pathname === '/api/v1' || pathname.startsWith('/api/v1/');

const UNSET_MESSAGE =
  `This call names no API version. Send the ${API_VERSION_HEADER} header (for example ${API_VERSIONS[API_VERSIONS.length - 1]}), ` +
  'or set your account default API version on the API keys page.';
const UNKNOWN_MESSAGE = `The ${API_VERSION_HEADER} header names no API version. Versions: ${API_VERSIONS.join(', ')}.`;

export function negotiateApiVersion(input: {
  readonly pathname: string;
  readonly header: string | string[] | undefined;
  readonly apiKey: boolean;
  readonly accountDefault?: ApiVersion | null;
}): VersionDecision {
  if (!isVersioned(input.pathname)) return { kind: 'none' };
  if (input.header !== undefined) {
    const version = parseApiVersion(Array.isArray(input.header) ? input.header.join(',') : input.header.trim());
    return version
      ? { kind: 'apply', version, source: 'header' }
      : { kind: 'refuse', status: 400, code: API_VERSION_UNKNOWN, message: UNKNOWN_MESSAGE };
  }
  if (!input.apiKey) return { kind: 'none' };
  return input.accountDefault
    ? { kind: 'apply', version: input.accountDefault, source: 'account' }
    : { kind: 'refuse', status: 400, code: API_VERSION_UNSET, message: UNSET_MESSAGE };
}

export function versionReplyHeaders(decision: VersionDecision): Record<string, string> {
  return decision.kind === 'apply' ? { [API_VERSION_HEADER]: decision.version, [API_VERSION_SOURCE_HEADER]: decision.source } : {};
}

function bodyObject(body: Buffer): object | null {
  if (body.length === 0) return null;
  try {
    const parsed: unknown = JSON.parse(body.toString('utf8'));
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function advisoriesFor(input: { readonly method: string; readonly pathname: string; readonly body: Buffer }): ApiDeprecation[] {
  const candidates = API_DEPRECATIONS.filter((d) => d.method === input.method.toUpperCase() && d.path === input.pathname);
  if (candidates.length === 0) return [];
  const body = bodyObject(input.body);
  return body ? candidates.filter((d) => Object.hasOwn(body, d.field)) : [];
}

export function advisoryReplyHeaders(advisories: readonly ApiDeprecation[]): Record<string, string> {
  const first = advisories.reduce<ApiDeprecation | null>((a, b) => (a === null || b.deprecatedIn < a.deprecatedIn ? b : a), null);
  if (first === null) return {};
  const sunset = advisories
    .map((a) => a.sunset)
    .filter((s): s is string => s !== null)
    .sort()
    .at(0);
  return {
    deprecation: deprecationHeaderValue(first.deprecatedIn),
    link: [...new Set(advisories.map((a) => a.changelog))].map((href) => `<${href}>; rel="deprecation"`).join(', '),
    ...(sunset === undefined ? {} : { sunset: new Date(sunset).toUTCString() }),
    [API_ADVISORIES_HEADER]: JSON.stringify(advisories),
  };
}
