import { API_VERSION_HEADER, LATEST_API_VERSION } from '@intafaced/contracts/api-versions';
import { AUTH_ERROR_CATALOGUE } from '@intafaced/contracts/auth-errors';
import { TRADE_ERROR_CATALOGUE } from '@intafaced/contracts/trade-errors';
import { SECTIONS, type Section } from '../developers-model';
import {
  CALL_COST,
  PRODUCTS,
  REST_REFERENCE,
  STREAM_REFERENCE,
  neverOnAKeyTable,
  permissionTable,
  routeLine,
  scopesOf,
  signedOutOf,
  type Product,
  type RestRoute,
} from '../developers-reference';

export const ROUTE_COUNT = REST_REFERENCE.length;
export const STREAM_COUNT = STREAM_REFERENCE.length;
export const ERROR_COUNT = TRADE_ERROR_CATALOGUE.length + AUTH_ERROR_CATALOGUE.length;

export const routesOf = (product: Product) => REST_REFERENCE.filter((route) => route.product === product);

export const productCounts = (): { product: Product; routes: number; streams: number }[] =>
  PRODUCTS.map((product) => ({
    product,
    routes: routesOf(product).length,
    streams: STREAM_REFERENCE.filter((stream) => stream.product === product).length,
  }));

export const routeByName = (name: string): RestRoute | undefined => REST_REFERENCE.find((route) => route.name === name);

const SIDE_ROUTES: Readonly<Record<string, readonly string[]>> = {
  quickstart: ['fetchTime'],
  rest: ['fetchOpenOrders'],
  reference: ['fetchTime'],
  hosts: ['fetchTime'],
  connectivity: ['fetchTime'],
  'order-types': ['fetchOrderTypes'],
  'bot-policy': ['fetchCapabilities'],
  'data-terms': ['fetchMarkets'],
  openapi: ['fetchRoutes'],
  quant: ['liveRuns'],
  'rate-limits': ['fetchCapabilities'],
  idempotency: ['venueOrderByKey'],
  changelog: ['fetchRoutes'],
  upcoming: ['fetchRoutes'],
  status: ['fetchTime'],
};

export function sideRoute(at: string): RestRoute {
  const named = (SIDE_ROUTES[at] ?? ['fetchCapabilities']).map(routeByName).find((route) => route !== undefined);
  return named ?? REST_REFERENCE[0]!;
}

export const isWrite = (route: RestRoute) => scopesOf(route).includes('trade:write');

const variable = (name: string) => `$${name.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase()}`;

export function curlOf(route: RestRoute, base: string): string {
  const path = route.path.replace(/:(\w+)/g, (_, name: string) => variable(name));
  const keyed = route.access === 'private';
  const lines = [`curl -X ${route.method} "${base}${path}"`];
  if (keyed) lines.push(`  -H "Authorization: Bearer $INTAFACED_API_KEY"`);
  lines.push(`  -H "${API_VERSION_HEADER}: ${LATEST_API_VERSION}"`);
  if (route.method !== 'GET' && route.method !== 'DELETE') lines.push(`  -H "Content-Type: application/json"`, `  -d "$BODY"`);
  if (keyed && isWrite(route))
    lines.push(
      `  -H "x-intafaced-request-timestamp: $T"`,
      `  -H "x-intafaced-request-nonce: $N"`,
      `  -H "x-intafaced-request-signature: $S"`,
    );
  return lines.join(' \\\n');
}

export type Answer = { status: string; code: string | null; kind: 'success' | 'signed-out' | 'scope' | 'rate' | 'refusal' };

export function answersOf(route: RestRoute): Answer[] {
  const signedOut = signedOutOf(route);
  return [
    { status: '200', code: null, kind: 'success' },
    ...(signedOut ? [{ status: String(signedOut.status), code: signedOut.code, kind: 'signed-out' as const }] : []),
    ...(scopesOf(route).length && route.access !== 'internal' ? [{ status: '403', code: 'scope.denied', kind: 'scope' as const }] : []),
    { status: '429', code: 'edge.rate_limited', kind: 'rate' },
    ...(route.refusals ?? []).flatMap((refusal) =>
      refusal.codes.map((code) => ({ status: refusal.status, code, kind: 'refusal' as const })),
    ),
  ];
}

export const SIGNATURE_ERRORS = AUTH_ERROR_CATALOGUE.filter((entry) => entry.category === 'signature');

export const callCost = CALL_COST;

export type DeskMatch = { href: string; title: string; line: string | null; section: boolean };

export function deskSearch(
  query: string,
  sectionTitle: (section: Section) => string,
  extra: readonly { href: string; title: string }[],
): DeskMatch[] {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const hit = (text: string) => words.every((word) => text.toLocaleLowerCase().includes(word));
  const pages = [
    ...SECTIONS.map((section) => ({
      href: `/developers/${section.id}`,
      title: sectionTitle(section),
      text: `${sectionTitle(section)} ${section.id}`,
    })),
    ...extra.map((page) => ({ ...page, text: page.title })),
  ]
    .filter((page) => hit(page.text))
    .map(({ href, title }) => ({ href, title, line: null, section: true }));
  const routes = REST_REFERENCE.filter((route) => hit(`${routeLine(route)} ${route.name} ${route.summary}`)).map((route) => ({
    href: `/developers/reference#${route.name}`,
    title: route.name,
    line: routeLine(route),
    section: false,
  }));
  return [...pages, ...routes];
}

export const scopeRoutes = (scope: string): RestRoute[] =>
  [...permissionTable(), ...neverOnAKeyTable()].find((row) => row.scope === scope)?.routes ?? [];
