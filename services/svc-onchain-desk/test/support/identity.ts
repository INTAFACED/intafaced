import { createServer } from 'node:http';
import { verifyServiceHeaders } from '@intafaced/contracts/service-auth';
import { freePort } from '@intafaced/feature-test-kit';

const SECRET = 'TEST-only-a-word-of-at-least-32-letters';

/** svc-identity, as far as this service asks it: whether an account is frozen. Whoever doesn't sign as this service gets no answer. */
export class PretendIdentity {
  /** The accounts that are frozen. */
  readonly frozen = new Set<string>();
  silent = false;
  settings = { IDENTITY_URL: '', INTERNAL_SERVICE_SECRET: SECRET };
  private readonly server = createServer((req, res) => {
    const rawBody = { retained: true as const, bytes: Buffer.alloc(0) };
    const { service } = verifyServiceHeaders(req.headers, SECRET, { rawBody, mode: 'require' });
    const userId = /^\/internal\/self-freeze\/([0-9a-f-]{36})$/.exec(req.url ?? '')?.[1];
    if (this.silent) return void res.writeHead(503).end();
    if (service !== 'svc-onchain-desk' || userId === undefined) return void res.writeHead(401).end();
    const frozen = this.frozen.has(userId);
    res.writeHead(200).end(JSON.stringify({ userId, frozen, since: frozen ? new Date().toISOString() : null }));
  });

  async start(): Promise<void> {
    const port = await freePort();
    this.settings = { ...this.settings, IDENTITY_URL: `http://127.0.0.1:${port}` };
    await new Promise<void>((ready) => this.server.listen(port, '127.0.0.1', ready));
  }
  stop(): void {
    this.server.close();
    this.server.closeAllConnections();
  }
}
