import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { verifyServiceHeaders } from '@intafaced/contracts/service-auth';
import { freePort } from '@intafaced/feature-test-kit';

class Accounts extends Set<string> {
  constructor(private readonly changed: (userId: string) => void) {
    super();
  }
  override add(userId: string): this {
    if (!this.has(userId)) this.changed(userId);
    return super.add(userId);
  }
  override delete(userId: string): boolean {
    if (this.has(userId)) this.changed(userId);
    return super.delete(userId);
  }
  override clear(): void {
    this.forEach((userId) => this.delete(userId));
  }
}

/** svc-identity, as far as this service asks it: whether an account is frozen. Whoever doesn't sign as this service gets no answer. */
export class PretendIdentity {
  /** The accounts that are frozen. */
  readonly frozen = new Accounts((userId) => this.changed.set(userId, new Date()));
  /** When each was last frozen, or opened again. */
  private readonly changed = new Map<string, Date>();
  readonly changedAt = (userId: string): Date | null => this.changed.get(userId) ?? null;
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
    const userId = /^\/internal\/account-pause\/([0-9a-f-]{36})$/.exec(req.url ?? '')?.[1];
    if (this.silent) return void res.writeHead(503).end();
    if (service !== 'svc-savings' || userId === undefined) return void res.writeHead(401).end();
    await this.asked(userId);
    if (this.silent) return void res.writeHead(503).end();
    const now = this.frozen.has(userId);
    if (!now) this.saidOpen.push({ userId, at: Date.now() });
    res.writeHead(200).end(JSON.stringify({ userId, now, changedAt: this.changed.get(userId)?.toISOString() ?? null }));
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
