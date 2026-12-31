import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { verifyServiceHeaders } from '@intafaced/contracts/service-auth';
import { freePort } from '@intafaced/feature-test-kit';

/** svc-identity, as far as this service asks it: whether an account is frozen. Whoever doesn't sign as this service gets no answer. */
export class PretendIdentity {
  /** The accounts that are frozen. */
  readonly frozen = new Set<string>();
  silent = false;
  /** Called as each question comes in, before it is answered. The answer waits for it. */
  asked: (userId: string) => void | Promise<void> = () => undefined;
  /** Each time somebody heard that an account isn't frozen. */
  readonly saidOpen: { readonly userId: string; readonly at: number }[] = [];
  private url = '';
  constructor(private readonly secret: string) {}
  private readonly server = createServer((req, res) => {
    void this.answer(req, res).catch(() => res.destroy());
  });
  private async answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const rawBody = { retained: true as const, bytes: Buffer.alloc(0) };
    const { service } = verifyServiceHeaders(req.headers, this.secret, { rawBody, mode: 'require' });
    const userId = /^\/internal\/self-freeze\/([0-9a-f-]{36})$/.exec(req.url ?? '')?.[1];
    if (this.silent) return void res.writeHead(503).end();
    if (service !== 'svc-savings' || userId === undefined) return void res.writeHead(401).end();
    await this.asked(userId);
    if (this.silent) return void res.writeHead(503).end();
    const frozen = this.frozen.has(userId);
    if (!frozen) this.saidOpen.push({ userId, at: Date.now() });
    res.writeHead(200).end(JSON.stringify({ userId, frozen, since: frozen ? new Date().toISOString() : null }));
  }
  get settings(): Record<string, string> {
    return { IDENTITY_URL: this.url };
  }
  async start(): Promise<this> {
    const port = await freePort();
    this.url = `http://127.0.0.1:${port}`;
    await new Promise<void>((ready) => this.server.listen(port, '127.0.0.1', ready));
    return this;
  }
  stop(): void {
    this.server.close();
    this.server.closeAllConnections();
  }
}
