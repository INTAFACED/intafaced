import { readFileSync } from 'node:fs';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { hashIn, transactionPage, type Practice } from '../practice.js';

const file = (name: string): string => readFileSync(new URL(`../../public/${name}`, import.meta.url), 'utf8');

/** The wallet for practice, which the second half of `pnpm build` makes out of `page/practice-wallet.js`. */
const practiceWallet = (): string => readFileSync(new URL('../../dist/page/practice-wallet.js', import.meta.url), 'utf8');

/** The plain pages. They load nothing from anywhere else, and talk only to this service and the person's own wallet. */
export function registerPages(
  server: FastifyInstance,
  { testWalletRpc, practice }: { testWalletRpc: string | undefined; practice: Practice | null },
): void {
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
  /** In practice nobody needs to know what a test network is. */
  const page = (name: string) => (practice === null ? file(name) : file(name).replace('Test network. ', ''));
  const send = (reply: FastifyReply, type: string, body: string) =>
    reply
      .header('content-security-policy', policy)
      .header('referrer-policy', 'no-referrer')
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', 'no-store')
      .type(type)
      .send(body);

  server.get('/', (_req, reply) => reply.redirect('/desk'));
  server.get('/desk', (_req, reply) => send(reply, 'text/html; charset=utf-8', page('desk.html')));
  server.get('/approve/:code', (_req, reply) => send(reply, 'text/html; charset=utf-8', page('approve.html')));
  server.get('/r/:code', (_req, reply) => send(reply, 'text/html; charset=utf-8', page('receipt.html')));
  for (const name of ['common.js', 'desk.js', 'approve.js', 'receipt.js'])
    server.get(`/assets/${name}`, (_req, reply) => send(reply, 'text/javascript; charset=utf-8', file(name)));
  server.get('/assets/style.css', (_req, reply) => send(reply, 'text/css; charset=utf-8', file('style.css')));
  server.get('/assets/test-wallet.js', (_req, reply) =>
    send(
      reply,
      'text/javascript; charset=utf-8',
      practice !== null
        ? practiceWallet()
        : testWalletRpc === undefined
          ? ''
          : file('test-wallet.js').replace("'TEST_WALLET_RPC'", () => JSON.stringify(testWalletRpc)),
    ),
  );
  if (practice !== null)
    server.get<{ Params: { hash: string } }>('/practice/tx/:hash', async (req, reply) => {
      const hash = hashIn(req.params.hash);
      const found = hash === null ? null : await practice.transaction(hash);
      return send(reply.status(found === null ? 404 : 200), 'text/html; charset=utf-8', transactionPage(found));
    });
}
