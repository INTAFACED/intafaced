import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { AuthError, requireScope, type Principal } from '@intafaced/auth';
import { LEDGER_PAGE_MAX, presentLedgerLine, type LedgerPages } from './ledger-history.js';
import { privateRead } from './route-inventory.js';

const ASSET = /^[A-Z0-9]{1,16}$/;
const CURSOR = /^[A-Za-z0-9_-]{1,256}$/;

export function attachLedgerHistory(
  app: FastifyInstance,
  ledger: LedgerPages | undefined,
  requirePrincipal: (req: FastifyRequest, reply: FastifyReply) => Principal | null,
): void {
  const bad = (reply: FastifyReply, message: string, intafacedCode: string) =>
    reply.code(400).send({ code: 'BadRequest', message, intafacedCode });

  app.get<{ Querystring: { limit?: string; code?: string; cursor?: string } }>('/api/v1/ledger', privateRead, async (req, reply) => {
    const principal = requirePrincipal(req, reply);
    if (!principal) return;
    if (!ledger)
      return reply
        .code(503)
        .send({ code: 'ExchangeNotAvailable', message: 'ledger history is not mounted', intafacedCode: 'trade.ledger_history_unmounted' });
    const raw = req.query.limit;
    const limit = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : NaN;
    if (!Number.isInteger(limit) || limit < 1 || limit > LEDGER_PAGE_MAX) {
      return bad(reply, `ledger limit must be 1 to ${LEDGER_PAGE_MAX}; refuse to invent one`, 'trade.ledger_limit_unset');
    }
    const code = req.query.code;
    if (code !== undefined && code !== '' && !ASSET.test(code)) return bad(reply, 'code must be an asset code', 'trade.invalid_filter');
    const cursor = req.query.cursor;
    if (cursor !== undefined && cursor !== '' && !CURSOR.test(cursor)) {
      return bad(reply, 'cursor must be the nextCursor of the previous page', 'trade.invalid_cursor');
    }
    try {
      requireScope(principal, 'trade:read');
      const page = await ledger.page({
        userId: principal.userId,
        limit,
        ...(code ? { assetId: code } : {}),
        ...(cursor ? { cursor } : {}),
      });
      return reply.code(200).send({ entries: page.entries.map(presentLedgerLine), nextCursor: page.nextCursor });
    } catch (err) {
      if (err instanceof AuthError)
        return reply.code(403).send({ code: 'PermissionDenied', message: err.message, intafacedCode: err.code });
      if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'ledger.history_cursor_invalid') {
        return bad(reply, 'cursor is not one the ledger issued; start again without it', 'trade.invalid_cursor');
      }
      throw err;
    }
  });
}
