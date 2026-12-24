import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Principal } from '@intafaced/auth';
import { badRequest, permissionDenied } from './ccxt-errors.js';
import { privateRead } from './route-inventory.js';

/**
 * Many reads of one signed-in person in one question. A page that is open asks the same dozen things every two seconds, and it is
 * their number that costs, here and at the edge, not their size. Each part goes to its own route with the caller's own headers, so
 * who may read what is decided there, exactly as if it had come alone.
 */
export const TOGETHER_PATH = '/api/v1/together';
export const TOGETHER_MOST = 24;
const LATE_MS = 1_000;
/** Only what a page reads: every step of the address starts with a letter or a digit, so no part climbs out of these two doors. */
const PART = /^\/api\/(v1\/venue|trade\/trpc)(\/[A-Za-z0-9][A-Za-z0-9._-]*)+(\?[^#\s]*)?$/;
/** These never end, or are files. */
const NOT_A_READ = /\/(stream|file)(\?|$)/;

const partOf = (address: string): string | null =>
  PART.test(address) && !NOT_A_READ.test(address) ? address.replace(/^\/api\/trade\//, '/') : null;

export interface TogetherDeps {
  readonly requirePrincipal: (req: FastifyRequest, reply: FastifyReply) => Principal | null;
  readonly lateMs?: number;
}

export function attachTogether(app: FastifyInstance, { requirePrincipal, lateMs = LATE_MS }: TogetherDeps): void {
  /** What its own route says, word for word, or null: then the page asks for this part alone. */
  const answer = async (req: FastifyRequest, url: string): Promise<string> => {
    const { statusCode, headers, payload } = await app.inject({ method: 'GET', url, headers: req.headers });
    return /^application\/json\b/.test(String(headers['content-type'])) && payload !== ''
      ? `{"status":${statusCode},"body":${payload}}`
      : 'null';
  };

  app.get<{ Querystring: { ask?: string | string[] } }>(TOGETHER_PATH, privateRead, async (req, reply) => {
    const principal = requirePrincipal(req, reply);
    if (!principal) return reply;
    if (principal.kid) {
      const refused = permissionDenied('An API key asks for one thing at a time', 'scope.denied');
      return reply.code(refused.status).send(refused.body);
    }
    const asked = [req.query.ask ?? []].flat();
    const parts = asked.map(partOf).filter((part) => part !== null);
    if (asked.length === 0 || asked.length > TOGETHER_MOST || parts.length < asked.length) {
      const refused = badRequest(`ask names 1 to ${TOGETHER_MOST} reads of this service`, 'trade.venue_request_invalid');
      return reply.code(refused.status).send(refused.body);
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    /** One slow part doesn't hold up the others. */
    const late = new Promise<string>((go) => (timer = setTimeout(go, lateMs, 'null')));
    const answers = await Promise.all(parts.map((url) => Promise.race([answer(req, url).catch(() => 'null'), late])));
    clearTimeout(timer);
    return reply
      .code(200)
      .type('application/json; charset=utf-8')
      .send(`{"answers":[${answers.join(',')}]}`);
  });
}
