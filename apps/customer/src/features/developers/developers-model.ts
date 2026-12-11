import { type Protocol, type Environment, PROTOCOLS, ENVIRONMENTS } from '@intafaced/contracts/customer-developers-developers-model';
export {
  type Protocol,
  type Environment,
  PROTOCOLS,
  ENVIRONMENTS,
  DATA_PRODUCTS,
  DATA_TERMS,
} from '@intafaced/contracts/customer-developers-developers-model';
export type Audience = 'exchange' | 'institutional' | 'embedded' | 'broker' | 'practice';

export const AUDIENCES: readonly Audience[] = ['exchange', 'institutional', 'embedded', 'broker', 'practice'];

const PAGE_SECTION_IDS = [
  'permissions',
  'rest',
  'reference',
  'changelog',
  'data-terms',
  'connectivity',
  'quickstart',
  'openapi',
  'status',
  'authentication',
  'errors',
  'rate-limits',
  'explorer',
  'order-types',
  'bot-policy',
  'idempotency',
  'quant',
  'websocket',
  'support',
] as const;
export type PageSectionId = (typeof PAGE_SECTION_IDS)[number];

export type Section =
  | { id: PageSectionId; audience: Audience; page: true; published?: never; waitsFor?: never }
  | { id: string; audience: Audience; page?: never; published: { href: string }; waitsFor?: never }
  | { id: string; audience: Audience; page?: never; published?: never; waitsFor: string };

export const SECTIONS: readonly Section[] = [
  { id: 'permissions', audience: 'exchange', page: true },
  { id: 'authentication', audience: 'exchange', page: true },
  { id: 'rest', audience: 'exchange', page: true },
  { id: 'reference', audience: 'exchange', page: true },
  { id: 'websocket', audience: 'exchange', page: true },
  { id: 'rate-limits', audience: 'exchange', page: true },
  { id: 'errors', audience: 'exchange', page: true },
  { id: 'order-types', audience: 'exchange', page: true },
  { id: 'bot-policy', audience: 'exchange', page: true },
  { id: 'idempotency', audience: 'exchange', page: true },
  { id: 'versioning', audience: 'exchange', waitsFor: 'DV-versioning-01' },
  { id: 'changelog', audience: 'exchange', page: true },
  { id: 'data-terms', audience: 'exchange', page: true },
  { id: 'connectivity', audience: 'institutional', page: true },
  { id: 'fix', audience: 'institutional', waitsFor: 'DV-fix-01' },
  { id: 'protocols', audience: 'institutional', waitsFor: 'DV-websocket-01' },
  { id: 'webhooks', audience: 'embedded', published: { href: '/pay/developer/webhooks' } },
  { id: 'sandbox', audience: 'embedded', published: { href: '/developers/sandbox' } },
  { id: 'business-cards', audience: 'embedded', published: { href: '/bank/business/cards#card-api' } },
  { id: 'apps', audience: 'broker', published: { href: '/developers/apps' } },
  { id: 'quickstart', audience: 'practice', page: true },
  { id: 'sdks', audience: 'practice', waitsFor: 'DV-tools-01' },
  { id: 'cli', audience: 'practice', waitsFor: 'DV-tools-02' },
  { id: 'mcp', audience: 'practice', waitsFor: 'DV-tools-02' },
  { id: 'quant', audience: 'practice', page: true },
  { id: 'explorer', audience: 'practice', page: true },
  { id: 'openapi', audience: 'practice', page: true },
  { id: 'support', audience: 'practice', page: true },
  { id: 'status', audience: 'practice', page: true },
];

export const sectionById = (id: string): Section | undefined => SECTIONS.find((section) => section.id === id);

export type HostCell = { state: 'unset' } | { state: 'set'; host: string };

export function hostTable(read: (protocol: Protocol, environment: Environment) => string | null = () => null) {
  return PROTOCOLS.flatMap((protocol) =>
    ENVIRONMENTS.map((environment) => {
      const host = read(protocol, environment)?.trim() ?? '';
      const cell: HostCell = host ? { state: 'set', host } : { state: 'unset' };
      return { protocol, environment, cell };
    }),
  );
}

export type HostRow = ReturnType<typeof hostTable>[number];

export const hostRows = (rows: readonly HostRow[] = hostTable()) => rows;

export type ConnectivityOption = 'internet' | 'redundant' | 'low_latency' | 'colocation';
export type ConnectivityState = 'available' | 'host_unset' | 'parked_hardware';

export function connectivityOptions(
  rows: readonly HostRow[] = hostTable(),
): { option: ConnectivityOption; state: ConnectivityState; hosts: HostRow[] }[] {
  const hosts = (environment: Environment) =>
    PROTOCOLS.map(
      (protocol) =>
        rows.find((row) => row.protocol === protocol && row.environment === environment) ?? {
          protocol,
          environment,
          cell: { state: 'unset' } as HostCell,
        },
    );
  const state = (named: HostRow[]): ConnectivityState => (named.every((row) => row.cell.state === 'set') ? 'available' : 'host_unset');
  const production = hosts('production');
  const regional = hosts('regional');
  return [
    { option: 'internet', state: state(production), hosts: production },
    { option: 'redundant', state: state(regional), hosts: regional },
    { option: 'low_latency', state: 'parked_hardware', hosts: [] },
    { option: 'colocation', state: 'parked_hardware', hosts: [] },
  ];
}

export function developersRoute(
  path: string,
):
  | { kind: 'home' }
  | { kind: 'hosts' }
  | { kind: 'status' }
  | { kind: 'changelog' }
  | { kind: 'upcoming' }
  | { kind: 'apps' }
  | { kind: 'downloads' }
  | { kind: 'section'; id: string }
  | { kind: 'errors-auth' }
  | { kind: 'unknown' } {
  const clean = path.split(/[?#]/)[0]!.replace(/\/+$/, '');
  if (clean === '/developers') return { kind: 'home' };
  if (clean === '/developers/changelog/upcoming') return { kind: 'upcoming' };
  if (clean === '/developers/errors/auth') return { kind: 'errors-auth' };
  const match = /^\/developers\/([^/]+)$/.exec(clean);
  if (!match) return { kind: 'unknown' };
  const id = match[1]!;
  if (id === 'hosts') return { kind: 'hosts' };
  if (id === 'status') return { kind: 'status' };
  if (id === 'changelog') return { kind: 'changelog' };
  if (id === 'apps') return { kind: 'apps' };
  if (id === 'downloads') return { kind: 'downloads' };
  return sectionById(id) ? { kind: 'section', id } : { kind: 'unknown' };
}
