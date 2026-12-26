import { readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';

const file = (name: string): string => readFileSync(new URL(`../../public/${name}`, import.meta.url), 'utf8');
const POLICY =
  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** The plain test page. It loads nothing from anywhere else. */
export function registerPages(server: FastifyInstance): void {
  for (const [path, name, type] of [
    ['/', 'index.html', 'text/html'],
    ['/assets/page.js', 'page.js', 'text/javascript'],
    ['/assets/style.css', 'style.css', 'text/css'],
  ] as const)
    server.get(path, (_req, reply) =>
      reply
        .header('content-security-policy', POLICY)
        .header('referrer-policy', 'no-referrer')
        .header('x-content-type-options', 'nosniff')
        .header('cache-control', 'no-store')
        .type(`${type}; charset=utf-8`)
        .send(file(name)),
    );
}
