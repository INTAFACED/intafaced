import { readFileSync } from 'node:fs';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { hashIn, transactionPage, type Practice } from '../practice.js';

/** Made by `page/make.mjs`, beside the built service. */
const made = (name: string): Buffer => readFileSync(new URL(`../../dist/page/${name}`, import.meta.url));

/** One page for the firm, for whoever approves and for whoever is paid. It loads nothing from anywhere else, and talks only to this service and the person's own wallet. */
export function registerPages(
  server: FastifyInstance,
  { testWalletRpc, practice }: { testWalletRpc: string | undefined; practice: Practice | null },
): void {
  const policy = [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "font-src 'self'",
    "img-src 'self' data:",
    `connect-src 'self'${testWalletRpc === undefined ? '' : ` ${new URL(testWalletRpc).origin}`}`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
  const send = (reply: FastifyReply, type: string, body: string | Buffer) =>
    reply
      .header('content-security-policy', policy)
      .header('referrer-policy', 'no-referrer')
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', 'no-store')
      .type(type)
      .send(body);

  server.get('/', (_req, reply) => reply.redirect('/desk'));
  for (const path of ['/desk', '/approve/:code', '/r/:code'])
    server.get(path, (_req, reply) => send(reply, 'text/html; charset=utf-8', made('index.html')));
  for (const [name, type] of [
    ['page.js', 'text/javascript; charset=utf-8'],
    ['page.css', 'text/css; charset=utf-8'],
    ['glass.woff2', 'font/woff2'],
  ] as const)
    server.get(`/assets/${name}`, (_req, reply) => send(reply, type, made(name)));
  /** Wallets of the page itself: in practice, in the local try-out, and none for whoever brings their own. */
  const wallet = (): string | Buffer => {
    if (practice !== null) return made('practice-wallet.js');
    if (testWalletRpc === undefined) return '';
    return made('test-wallet.js')
      .toString()
      .replace("'TEST_WALLET_RPC'", () => JSON.stringify(testWalletRpc));
  };
  server.get('/assets/test-wallet.js', (_req, reply) => send(reply, 'text/javascript; charset=utf-8', wallet()));
  if (practice !== null)
    server.get<{ Params: { hash: string } }>('/practice/tx/:hash', async (req, reply) => {
      const hash = hashIn(req.params.hash);
      const found = hash === null ? null : await practice.transaction(hash);
      return send(reply.status(found === null ? 404 : 200), 'text/html; charset=utf-8', transactionPage(found));
    });
}
