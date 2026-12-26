/* oxlint-disable typescript/no-explicit-any -- open JSON from the service and fakes with only some of its parts */
import { sleep } from '@intafaced/contracts/sleep';
import { createServer, type Server } from 'node:http';
import { verifyWebhook, WEBHOOK_SIGNATURE_HEADER } from '@intafaced/payout-desk-contract';

export interface Received {
  id: string;
  type: string;
  data: Record<string, any>;
  signed: boolean;
  /** Which of the addresses here it was sent to. */
  path: string;
}

/** The firm's own server: takes webhooks, checks the signature, and can be told to fail. */
export class FirmServer {
  readonly received: Received[] = [];
  readonly secrets = new Map<string, string>();
  /** Answers this many requests with a 500 first. */
  failures = 0;
  /** Finds the secret of an address nobody told us about. */
  findSecret: (name: string) => Promise<string> = async () => '';
  /** How long an address takes to answer, in milliseconds. */
  slow = new Map<string, number>();
  onEvent: (event: Received) => void = () => undefined;
  private server: Server | undefined;
  private port = 0;

  get host(): string {
    return `127.0.0.1:${this.port}`;
  }
  url(name: string): string {
    return `http://${this.host}/${name}`;
  }

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
      req.on('end', async () => {
        const pause = this.slow.get(req.url!.slice(1));
        if (pause !== undefined) await sleep(pause);
        if (this.failures > 0) {
          this.failures--;
          res.writeHead(500).end();
          return;
        }
        const name = req.url!.slice(1);
        const secret = this.secrets.get(name) ?? (await this.findSecret(name));
        const header = req.headers[WEBHOOK_SIGNATURE_HEADER];
        const signed = verifyWebhook(secret, {
          body,
          header: typeof header === 'string' ? header : undefined,
          nowUnixSeconds: Math.floor(Date.now() / 1000),
        });
        const event = { ...(JSON.parse(body) as Omit<Received, 'signed' | 'path'>), signed, path: name };
        this.received.push(event);
        this.onEvent(event);
        res.writeHead(200).end();
      });
    });
    await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', resolve));
    const address = this.server.address();
    if (typeof address === 'object' && address) this.port = address.port;
  }

  async stop(): Promise<void> {
    this.server?.closeAllConnections();
    await new Promise((resolve) => this.server?.close(resolve));
  }
}
