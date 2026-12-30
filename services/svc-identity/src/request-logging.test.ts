import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { serviceAuthHeadersForBody } from '@intafaced/contracts/service-auth';
import { BOOT_INTERNAL_SECRET, BOOT_TIMEOUT_MS, bootIdentity } from './boot.testkit.js';

const ID = '11111111-1111-4111-8111-111111111111';

/** Where the service's own logger writes. It goes past process.stdout, so it is caught at the logger itself. */
function streamOf(log: object): { write: (line: string) => unknown } {
  for (let at: object | null = log; at; at = Object.getPrototypeOf(at)) {
    const key = Object.getOwnPropertySymbols(at).find((s) => s.description === 'pino.stream');
    if (key) return Reflect.get(at, key);
  }
  throw new Error('the logger has no stream');
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('svc-identity request logging', () => {
  // Catches: whom somebody looked up, readable by whoever can read our logs.
  it(
    'keeps which call it was and leaves out what was asked for',
    async () => {
      const { app } = await bootIdentity({ LOG_LEVEL: 'info' }, ({ values }) => {
        if (values.includes(ID)) throw new Error('database away');
        return undefined;
      });
      const lines: string[] = [];
      const keep = (chunk: unknown) => {
        lines.push(...String(chunk).split('\n').filter(Boolean));
        return true;
      };
      vi.spyOn(process.stdout, 'write').mockImplementation(keep);
      vi.spyOn(streamOf(app.log), 'write').mockImplementation(keep);
      // The service's own error line is written only when the answer already counts as failed.
      app.server.prependListener('request', (req, res) => {
        if (req.url?.startsWith('/internal/account/')) res.statusCode = 500;
      });
      await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve));
      const at = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
      const asked = encodeURIComponent(JSON.stringify({ handle: 'secret_name' }));
      try {
        await fetch(`${at}/trpc/users.resolveHandle?input=${asked}`);
        await fetch(`${at}/internal/trading-restriction/${ID}`);
        const failed = await fetch(`${at}/internal/account/${ID}?input=${asked}`, {
          headers: serviceAuthHeadersForBody('svc-trade', BOOT_INTERNAL_SECRET, ''),
        });
        expect(failed.status).toBe(500);
        app.log.warn({ req: { method: 'GET', url: `/trpc/users.resolveHandle?input=${asked}`, headers: {} } }, 'a line of our own');
        await vi.waitFor(() => expect(lines.join('\n')).toContain('/internal/trading-restriction/'));
      } finally {
        await app.close();
      }
      expect(lines.join('\n')).not.toContain('secret_name');
      const shown = lines
        .map((line): { msg: string; url?: string; req?: { url: string } } => JSON.parse(line))
        .map((line) => [line.msg, line.req?.url ?? line.url]);
      expect(shown).toHaveLength(5);
      expect(shown).toEqual(
        expect.arrayContaining([
          ['incoming request', '/trpc/users.resolveHandle'],
          ['incoming request', `/internal/trading-restriction/${ID}`],
          ['incoming request', `/internal/account/${ID}`],
          ['database away', `/internal/account/${ID}`],
          ['a line of our own', '/trpc/users.resolveHandle'],
        ]),
      );
    },
    BOOT_TIMEOUT_MS,
  );
});
