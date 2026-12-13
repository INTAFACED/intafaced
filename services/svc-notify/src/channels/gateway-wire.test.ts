import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { EmailChannel, SmsChannel } from './adapters.js';
import type { OutboundMessage } from './channel.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');

const TOKEN = 'a-token-long-enough-to-pass';

interface Recorded {
  readonly method: string;
  readonly path: string;
  readonly headers: Record<string, string | undefined>;
  readonly raw: string;
  readonly body: Record<string, unknown>;
}

interface Reply {
  readonly status: number;
  readonly body?: string;
  readonly headers?: Record<string, string>;
  readonly hang?: boolean;
}

class FakeGateway {
  readonly received: Recorded[] = [];
  private constructor(
    private readonly server: Server,
    readonly url: string,
  ) {}

  static async start(reply: (callNumber: number, recorded: Recorded) => Reply): Promise<FakeGateway> {
    let self: FakeGateway;
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let parsed: Record<string, unknown> = {};
        try {
          parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
        } catch {
          parsed = {};
        }
        const recorded: Recorded = {
          method: req.method ?? '',
          path: req.url ?? '',
          headers: req.headers as Record<string, string | undefined>,
          raw,
          body: parsed,
        };
        self.received.push(recorded);

        const answer = reply(self.received.length, recorded);
        if (answer.hang) return;
        res.writeHead(answer.status, { 'content-type': 'application/json', ...answer.headers });
        res.end(answer.body ?? '');
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    self = new FakeGateway(server, `http://127.0.0.1:${port}/send`);
    return self;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }
}

const running: FakeGateway[] = [];
async function gateway(reply: (n: number, r: Recorded) => Reply): Promise<FakeGateway> {
  const g = await FakeGateway.start(reply);
  running.push(g);
  return g;
}
const ok = (): Reply => ({ status: 202, body: JSON.stringify({ id: 'gw-1' }) });

async function failure(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (err) {
    return err as Error;
  }
  throw new Error('expected the delivery to be rejected, but it resolved');
}

afterEach(async () => {
  while (running.length > 0) await running.pop()!.stop();
});

function message(over: Partial<OutboundMessage> = {}): OutboundMessage {
  return {
    notificationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    userId: '11111111-1111-4111-8111-111111111111',
    channel: 'email',
    kind: 'bank.margin_call',
    severity: 'critical',
    titleKey: 'notify.bank.margin_call.title',
    bodyKey: 'notify.bank.margin_call.body',
    title: 'Margin call on your loan',
    body: 'Add 0.0415 BTC to restore your margin.',
    href: '/bank/loans/abc',
    locale: 'en',
    address: 'borrower@example.com',
    idempotencyKey: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa:email',
    ...over,
  };
}

describe('what actually goes out on the socket', () => {
  it('sends nothing at all when the address is not routable on this channel', async () => {
    const g = await gateway(ok);
    const sms = new SmsChannel({ url: g.url, token: TOKEN, timeoutMs: 2_000, maxChars: 480 });

    await expect(sms.deliver(message({ channel: 'sms', address: '07700900000' }))).rejects.toMatchObject({
      name: 'ChannelRefusal',
      code: 'channel.target_unroutable',
    });
    await expect(
      new EmailChannel({ url: g.url, token: TOKEN, timeoutMs: 2_000 }).deliver(message({ address: 'borrower@localhost' })),
    ).rejects.toMatchObject({ code: 'channel.target_unroutable' });

    expect(g.received).toHaveLength(0);
  });
});

describe('what the adapter does when the gateway misbehaves', () => {
  const cases: ReadonlyArray<{ status: number; retryable: boolean; why: string }> = [
    { status: 500, retryable: true, why: 'the gateway is broken and may not be in a minute' },
    { status: 503, retryable: true, why: 'unavailable is the definition of transient' },
    { status: 429, retryable: true, why: 'rate limited — back off, do not give up' },
    { status: 408, retryable: true, why: 'the gateway timed out reading us' },
    { status: 400, retryable: false, why: 'we sent something malformed; sending it again will not fix it' },
    { status: 401, retryable: false, why: 'the token is wrong for every message, so retrying triples a bad-credential rate' },
    { status: 403, retryable: false, why: 'as 401' },
    { status: 404, retryable: false, why: 'the configured URL is wrong' },
    { status: 422, retryable: false, why: 'the gateway rejected the address; a retry is a busy loop' },
  ];

  for (const { status, retryable, why } of cases) {
    it(`maps ${status} to retryable=${retryable} — ${why}`, async () => {
      const g = await gateway(() => ({ status, body: 'nope' }));
      await expect(new EmailChannel({ url: g.url, token: TOKEN, timeoutMs: 2_000 }).deliver(message())).rejects.toMatchObject({
        name: 'ChannelDeliveryError',
        retryable,
        status,
      });
      expect(g.received).toHaveLength(1);
    });
  }

  it('gives up on a gateway that never answers, and calls it retryable', async () => {
    const g = await gateway(() => ({ status: 200, hang: true }));
    const started = TEST_NOW_MS;

    await expect(new EmailChannel({ url: g.url, token: TOKEN, timeoutMs: 300 }).deliver(message())).rejects.toMatchObject({
      name: 'ChannelDeliveryError',
      retryable: true,
    });

    expect(TEST_NOW_MS - started).toBeLessThan(3_000);
    expect(g.received).toHaveLength(1);
  });

  it('redacts a mailbox echo and a percent-encoded address when only the case differs', async () => {
    const address = 'Borrower+Tag@Example.COM';
    const encoded = encodeURIComponent(address);
    const lowerHex = encoded.replace(/%[0-9A-F]{2}/g, (token) => token.toLowerCase());
    const lowerEncoded = encodeURIComponent(address.toLowerCase()).replace(/%[0-9A-F]{2}/g, (token) => token.toLowerCase());
    expect(lowerHex).not.toBe(encoded);
    expect(lowerHex).toContain('%2b');
    expect(address.toLowerCase()).not.toBe(address);

    const g = await gateway(() => ({
      status: 400,
      body: `rejected ${address.toLowerCase()} via ${lowerHex} and ${lowerEncoded}`,
    }));
    const err = await failure(new EmailChannel({ url: g.url, token: TOKEN, timeoutMs: 2_000 }).deliver(message({ address })));
    const detail = err.message;

    expect(detail.toLowerCase()).not.toContain(address.toLowerCase());
    expect(detail.toLowerCase()).not.toContain('%2b');
    expect(detail.toLowerCase()).not.toContain('example.com');
    expect(detail).toContain('[address redacted]');
    expect(detail).toContain('400');
    expect(detail).toContain('rejected');

    const handset = '+447700900000';
    const handsetHex = encodeURIComponent(handset).replace(/%[0-9A-F]{2}/g, (token) => token.toLowerCase());
    expect(handsetHex).toBe('%2b447700900000');
    const sms = await gateway(() => ({ status: 422, body: `The To number ${handsetHex} is not valid` }));
    const smsErr = await failure(
      new SmsChannel({ url: sms.url, token: TOKEN, timeoutMs: 2_000, maxChars: 480 }).deliver(
        message({ channel: 'sms', address: handset }),
      ),
    );
    expect(smsErr.message).not.toContain(handset);
    expect(smsErr.message).not.toContain('447700900000');
    expect(smsErr.message.toLowerCase()).not.toContain('%2b');
    expect(smsErr.message).toContain('[address redacted]');
    expect(smsErr.message).toContain('is not valid');
  });
});
