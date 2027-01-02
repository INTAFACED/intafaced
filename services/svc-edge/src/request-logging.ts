import { LogController, type FastifyLoggerOptions, type FastifyReply, type FastifyRequest } from 'fastify';
import { resolvedPathname } from './kill-switch.js';

export const DEFAULT_EDGE_REQUEST_LOGGING = false;

const QUIET_PROBE_PATHS = new Set(['/health', '/ready', '/metrics']);

export function isQuietProbePath(url: string): boolean {
  const query = url.indexOf('?');
  const pathname = query === -1 ? url : url.slice(0, query);
  return QUIET_PROBE_PATHS.has(pathname);
}

export class EdgeLogController extends LogController {
  readonly #quietAll: boolean;

  constructor(options: { readonly requestLogging?: boolean } = {}) {
    super({ disableRequestLogging: false });
    this.#quietAll = !(options.requestLogging ?? DEFAULT_EDGE_REQUEST_LOGGING);
  }

  override incomingRequest(request: FastifyRequest, reply: FastifyReply): void {
    if (this.#quietAll || isQuietProbePath(request.url)) return;
    super.incomingRequest(request, reply);
  }

  override requestCompleted(error: Error | null | undefined, request: FastifyRequest, reply: FastifyReply): void {
    if (!error && reply.statusCode < 500 && (this.#quietAll || isQuietProbePath(request.url))) return;
    super.requestCompleted(error, request, reply);
  }

  override routeNotFound(request: FastifyRequest, reply: FastifyReply): void {
    if (this.#quietAll) return;
    super.routeNotFound(request, reply);
  }
}

/** Where money goes between people, the address holds a name or the code of a link. These are the only words of it that a log needs. */
const BETWEEN_PEOPLE = '/api/people-pay/';
const WHAT = new Set(['asks', 'bills', 'links', 'outcomes', 'overview', 'payments', 'people', 'repeats', 'sends']);
const DOES = new Set([
  'back-words',
  'collect',
  'decline',
  'open',
  'remind',
  'sign',
  'stop',
  'stop-words',
  'take-back',
  'withdraw',
  'words',
]);

/** Rooms whose addresses hold codes, wallets and order numbers, with the words of their own paths. Any other part is left out, so a path with a new word loses only that. */
const ROOMS: readonly { readonly at: string; readonly says: ReadonlySet<string> }[] = [
  {
    at: '/api/firm-payouts/',
    says: new Set(
      'v1 room desk approver join payouts list ask sign withdraw go-on moved approvals receipts firm firms settings keys config'.split(' '),
    ),
  },
  {
    at: '/api/onchain/',
    says: new Set(
      'v1 desk wallets proof prove practice-money quotes orders draft outcomes cancellation cancel plans repeat stop acting end begun away approval withdrawal trades'.split(
        ' ',
      ),
    ),
  },
];
/** Our own number of something. It opens nothing for anybody but its owner. */
const OWN_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const FIELD = /^[a-z][a-z0-9_.-]{0,40}$/i;
/** Behind the question mark: what was asked about, without what somebody put there. */
function withoutValues(url: string): string {
  const [path = '', ...query] = url.split('?');
  if (query.length === 0) return path;
  const fields = query
    .join('?')
    .split('&')
    .map((one) => one.split('=', 1)[0] ?? '');
  return `${path}?${fields.map((name) => (FIELD.test(name) ? `${name}=…` : '…')).join('&')}`;
}

/** An address as our own logs may show it. */
export function loggedPath(url: string): string {
  const path = resolvedPathname(url);
  if (path === null)
    return /people-?pay/i.test(decoded(url))
      ? BETWEEN_PEOPLE
      : (ROOMS.find(({ at }) => decoded(url).toLowerCase().includes(at.slice(0, -1)))?.at ?? withoutValues(url));
  const room = ROOMS.find(({ at }) => path.startsWith(at));
  if (room !== undefined) {
    const parts = path.slice(room.at.length).split('/');
    const [, query] = withoutValues(url).split('?');
    return `${room.at}${parts.map((part) => (part === '' || room.says.has(part) || OWN_ID.test(part) ? part : '…')).join('/')}${query === undefined ? '' : `?${query}`}`;
  }
  if (!path.startsWith(BETWEEN_PEOPLE)) return withoutValues(url);
  const [version = '', what = '', whose, does, ...more] = path.slice(BETWEEN_PEOPLE.length).split('/');
  const known = [version === 'v1' ? version : '…', ...(what === '' ? [] : [WHAT.has(what) ? what : '…'])];
  return `${BETWEEN_PEOPLE}${[...known, ...(whose === undefined ? [] : ['…']), ...(does === undefined ? [] : [DOES.has(does) ? does : '…']), ...more.map(() => '…')].join('/')}`;
}
function decoded(url: string): string {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
}
const shown = (path: unknown): unknown => (typeof path === 'string' ? loggedPath(path) : path);
/** For every line this service writes, whoever writes it. `req` is Fastify's own, with the address as above. */
export const EDGE_LOG_SERIALIZERS: NonNullable<FastifyLoggerOptions['serializers']> & Record<'path' | 'rawUrl', (of: unknown) => unknown> =
  {
    path: shown,
    rawUrl: shown,
    req: (req) => ({
      method: req.method,
      url: loggedPath(req.url),
      version: String(req.headers?.['accept-version'] ?? '') || undefined,
      host: req.host,
      remoteAddress: req.ip,
      remotePort: req.socket?.remotePort,
    }),
  };
