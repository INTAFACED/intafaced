import { readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { EXAMPLE_FILES } from '../files/example.js';

/** Made by `page/make.mjs`, beside the built service. */
const made = (name: string): Buffer => readFileSync(new URL(`../../dist/page/${name}`, import.meta.url));
const POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  // The marks of the coins stand in the page itself.
  'img-src data:',
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');
const HTML = 'text/html; charset=utf-8';

/** The page, and the example it shows to whoever has no record yet. It loads nothing from anywhere else. */
export function registerPages(server: FastifyInstance): void {
  for (const [path, name, type] of [
    ['/', 'index.html', HTML],
    ['/page.js', 'page.js', 'text/javascript; charset=utf-8'],
    ['/page.css', 'page.css', 'text/css; charset=utf-8'],
    ['/glass.woff2', 'glass.woff2', 'font/woff2'],
  ] as const)
    server.get(path, (_req, reply) =>
      reply
        .header('content-security-policy', POLICY)
        .header('referrer-policy', 'no-referrer')
        .header('x-content-type-options', 'nosniff')
        .header('cache-control', 'no-store')
        .type(type)
        .send(made(name)),
    );
  for (const { path, type, name, bytes } of EXAMPLE_FILES)
    server.get(path, (_req, reply) =>
      reply
        .header('content-disposition', `attachment; filename="${name}"`)
        .header('x-content-type-options', 'nosniff')
        .header('cache-control', 'no-store')
        .type(type)
        .send(bytes),
    );
}
