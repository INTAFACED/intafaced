import { readFileSync } from 'node:fs';
import type { FastifyInstance, FastifyReply } from 'fastify';

const file = (name: string): string => readFileSync(new URL(`../../public/${name}`, import.meta.url), 'utf8');

/** The plain pages. They load nothing from anywhere else, and talk only to this service and the person's own wallet. */
export function registerPages(server: FastifyInstance, testWalletRpc: string | undefined): void {
  const policy = [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    `connect-src 'self'${testWalletRpc === undefined ? '' : ` ${new URL(testWalletRpc).origin}`}`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
  const send = (reply: FastifyReply, type: string, body: string) =>
    reply
      .header('content-security-policy', policy)
      .header('referrer-policy', 'no-referrer')
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', 'no-store')
      .type(type)
      .send(body);

  server.get('/', (_req, reply) => reply.redirect('/desk'));
  server.get('/desk', (_req, reply) => send(reply, 'text/html; charset=utf-8', file('desk.html')));
  server.get('/approve/:code', (_req, reply) => send(reply, 'text/html; charset=utf-8', file('approve.html')));
  server.get('/r/:code', (_req, reply) => send(reply, 'text/html; charset=utf-8', file('receipt.html')));
  for (const name of ['common.js', 'desk.js', 'approve.js', 'receipt.js'])
    server.get(`/assets/${name}`, (_req, reply) => send(reply, 'text/javascript; charset=utf-8', file(name)));
  server.get('/assets/style.css', (_req, reply) => send(reply, 'text/css; charset=utf-8', file('style.css')));
  server.get('/assets/test-wallet.js', (_req, reply) =>
    send(
      reply,
      'text/javascript; charset=utf-8',
      testWalletRpc === undefined ? '' : file('test-wallet.js').replace("'TEST_WALLET_RPC'", () => JSON.stringify(testWalletRpc)),
    ),
  );
}
