import type { TakenBack } from '@intafaced/contracts/identity-live-sign-ins-client';
import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import { createHash, createHmac } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { MemoryNotifyStore } from './store.js';
import { MemoryDeliveryStore, MemoryTargetStore, type UpsertTargetInput } from './channel-store.js';
import { NotifyService, type NotifyServiceOptions } from './notify-service.js';
import { NotificationDispatcher } from './dispatch.js';
import { ChannelRegistry } from './channels/registry.js';
import { InAppChannel, UnconfiguredChannel } from './channels/gateway.js';
import { ChannelDeliveryError, type NotificationChannel, type OutboundMessage, type DeliveryReceipt } from './channels/channel.js';
import { TargetRateLimiter } from './target-rate-limit.js';
import { openStatusMailer } from './status-page/mailer.js';
import { EmailChannel, SmsChannel } from './channels/adapters.js';
import { renderVerification } from './channels/render.js';

const USER = '11111111-1111-4111-8111-111111111111';

class SpyChannel implements NotificationChannel {
  readonly unavailableReason = null;
  readonly sent: OutboundMessage[] = [];

  constructor(
    readonly channel: 'email' | 'push' | 'sms',
    private readonly behaviour: 'ok' | 'retryable' | 'permanent' = 'ok',
  ) {}

  async deliver(message: OutboundMessage) {
    this.sent.push(message);
    if (this.behaviour === 'retryable')
      throw new ChannelDeliveryError(this.channel, 'gateway responded 503', { retryable: true, status: 503 });
    if (this.behaviour === 'permanent')
      throw new ChannelDeliveryError(this.channel, 'gateway responded 422', { retryable: false, status: 422 });
    return { reference: `ref-${this.sent.length}` };
  }
}

function registry(over: readonly NotificationChannel[] = []): ChannelRegistry {
  const base: NotificationChannel[] = [
    new InAppChannel(),
    new UnconfiguredChannel('email', ['NOTIFY_EMAIL_GATEWAY_URL', 'NOTIFY_EMAIL_GATEWAY_TOKEN']),
    new UnconfiguredChannel('push', ['NOTIFY_PUSH_GATEWAY_URL', 'NOTIFY_PUSH_GATEWAY_TOKEN']),
    new UnconfiguredChannel('sms', ['NOTIFY_SMS_GATEWAY_URL', 'NOTIFY_SMS_GATEWAY_TOKEN']),
  ];
  const merged = new Map(base.map((c) => [c.channel, c]));
  for (const c of over) merged.set(c.channel, c);
  return new ChannelRegistry([...merged.values()]);
}

describe('addresses are confirmed before anything is sent to them', () => {
  // Catches: an address somebody else confirmed while they were in the account still being mailed after the person locked them out.
  it('an address confirmed before the account was taken back is told nothing until it is confirmed again', async () => {
    const email = new SpyChannel('email');
    const targets = new MemoryTargetStore();
    const channels = registry([email]);
    let takenBack: TakenBack | 'unknown' = null;
    const dispatcher = new NotificationDispatcher(channels, targets, new MemoryDeliveryStore(), {
      maxAttempts: 3,
      outOfAppEnabled: true,
      liveSignIns: async () => 'unknown',
      takenBackAt: async () => takenBack,
    });
    const confirm = async (at: Date) => {
      await targets.upsert({
        userId: USER,
        channel: 'email',
        address: 'a@example.com',
        locale: 'en',
        verifyTokenHash: 'h',
        verifyExpiresAt: new Date(at.getTime() + 1),
      });
      expect(await targets.markVerified(USER, 'email', 'h', at)).toBe(true);
    };
    const store = new MemoryNotifyStore();
    const notify = new NotifyService(
      store,
      { fanoutEnabled: true },
      { targets, deliveries: new MemoryDeliveryStore(), channels, dispatcher },
    );
    let n = 0;
    const tell = async (kind = 'trade.fill') => {
      const { dispatch } = await notify.create({
        userId: USER,
        kind,
        titleKey: 't',
        bodyKey: 'b',
        params: {},
        href: null,
        severity: 'critical',
        sourceSubject: 'test',
        sourceIdempotencyKey: `k${++n}`,
      });
      return dispatch?.outcomes.find((one) => one.channel === 'email');
    };
    await confirm(new Date('2026-10-01T00:00:00Z'));
    expect(await tell()).toMatchObject({ status: 'accepted' });
    takenBack = 'unknown';
    expect(await tell()).toMatchObject({ status: 'failed', untold: true, retryable: true });
    takenBack = new Date('2026-10-02T00:00:00Z');
    expect(await tell()).toMatchObject({ status: 'refused', code: 'channel.target_unverified' });
    expect(email.sent).toHaveLength(1);
    await confirm(new Date('2026-10-03T00:00:00Z'));
    expect(await tell()).toMatchObject({ status: 'accepted' });

    // While we hold the account frozen its trades go on, so a danger is told. Nothing else is, and the address stands afterwards.
    takenBack = { frozen: true, at: new Date('2026-10-02T00:00:00Z') };
    expect(await tell('trade.urgent.forced_close')).toMatchObject({ status: 'accepted' });
    expect(await tell()).toMatchObject({ status: 'refused' });
    takenBack = new Date('2026-10-02T00:00:00Z');
    expect(await tell()).toMatchObject({ status: 'accepted' });
    takenBack = { frozen: true, at: new Date('2026-10-04T00:00:00Z') };
    expect(await tell('trade.urgent.forced_close')).toMatchObject({ status: 'refused' });
  });

  it('refuses register when the per-user rate limit is spent — no extra SMS', async () => {
    const email = new SpyChannel('email');
    const limiter = new TargetRateLimiter({
      register: { max: 2, windowMs: 60_000 },
      verify: { max: 50, windowMs: 60_000 },
    });
    const store = new MemoryNotifyStore();
    const targets = new MemoryTargetStore();
    const deliveries = new MemoryDeliveryStore();
    const channels = registry([email]);
    const dispatcher = new NotificationDispatcher(channels, targets, deliveries, {
      maxAttempts: 3,
      outOfAppEnabled: true,
      liveSignIns: async () => 'unknown',
      takenBackAt: async () => null,
    });
    const notify = new NotifyService(
      store,
      { fanoutEnabled: true, verifyTtlMinutes: 15, verifyCodePepper: 'test-verify-pepper', targetRateLimiter: limiter },
      { targets, deliveries, channels, dispatcher },
    );

    expect((await notify.registerTarget({ userId: USER, channel: 'email', address: 'a@example.com', locale: 'en' })).status).toBe('sent');
    expect((await notify.registerTarget({ userId: USER, channel: 'email', address: 'b@example.com', locale: 'en' })).status).toBe('sent');
    const third = await notify.registerTarget({ userId: USER, channel: 'email', address: 'c@example.com', locale: 'en' });
    expect(third).toMatchObject({ status: 'refused', code: 'channel.register_rate_limited' });
    expect(email.sent).toHaveLength(2);
  });

  it('a new push address its service does not know yet costs no try, and such answers are bounded too', async () => {
    let status = 410;
    const push: NotificationChannel & { asked: number } = {
      channel: 'push',
      unavailableReason: null,
      asked: 0,
      async deliver() {
        this.asked += 1;
        if (status !== 201) throw new ChannelDeliveryError('push', `gateway responded ${status}`, { retryable: false, status });
        return { reference: null };
      },
    };
    const targets = new MemoryTargetStore();
    const deliveries = new MemoryDeliveryStore();
    const channels = registry([push]);
    const dispatcher = new NotificationDispatcher(channels, targets, deliveries, {
      maxAttempts: 3,
      outOfAppEnabled: true,
      liveSignIns: async () => 'unknown',
      takenBackAt: async () => null,
    });
    const service = (limiter: TargetRateLimiter) =>
      new NotifyService(
        new MemoryNotifyStore(),
        { fanoutEnabled: true, verifyTtlMinutes: 15, verifyCodePepper: 'test-verify-pepper', targetRateLimiter: limiter },
        { targets, deliveries, channels, dispatcher },
      );
    const address = JSON.stringify({ endpoint: 'https://fcm.googleapis.com/fcm/send/young', keys: {} });
    const input = { userId: USER, channel: 'push', address, locale: 'en' } as const;

    const notify = service(new TargetRateLimiter());
    for (let i = 0; i < 6; i++)
      expect(await notify.registerTarget(input)).toMatchObject({ status: 'refused', code: 'channel.address_not_ready' });
    status = 201;
    for (let i = 0; i < 3; i++) expect((await notify.registerTarget(input)).status).toBe('sent');
    expect(await notify.registerTarget(input)).toMatchObject({ status: 'refused', code: 'channel.register_rate_limited' });

    // Two early answers are free, the next three spend the person's own tries, and then nothing leaves any more.
    status = 410;
    push.asked = 0;
    const bounded = service(new TargetRateLimiter({ early: { max: 2, windowMs: 60_000 } }));
    for (let i = 0; i < 5; i++)
      expect(await bounded.registerTarget(input)).toMatchObject({ status: 'refused', code: 'channel.address_not_ready' });
    expect(await bounded.registerTarget(input)).toMatchObject({ status: 'refused', code: 'channel.register_rate_limited' });
    expect(push.asked).toBe(5);
  });

  it('refuses verify when the per-user rate limit is spent — named code, not silent false', async () => {
    const limiter = new TargetRateLimiter({
      register: { max: 50, windowMs: 60_000 },
      verify: { max: 2, windowMs: 60_000 },
    });
    const email = new SpyChannel('email');
    const store = new MemoryNotifyStore();
    const targets = new MemoryTargetStore();
    const deliveries = new MemoryDeliveryStore();
    const channels = registry([email]);
    const dispatcher = new NotificationDispatcher(channels, targets, deliveries, {
      maxAttempts: 3,
      outOfAppEnabled: true,
      liveSignIns: async () => 'unknown',
      takenBackAt: async () => null,
    });
    const notify = new NotifyService(
      store,
      { fanoutEnabled: true, verifyTtlMinutes: 15, verifyCodePepper: 'test-verify-pepper', targetRateLimiter: limiter },
      { targets, deliveries, channels, dispatcher },
    );
    await notify.registerTarget({ userId: USER, channel: 'email', address: 'new@example.com', locale: 'en' });

    expect(await notify.verifyTarget(USER, 'email', '000000')).toEqual({ status: 'rejected' });
    expect(await notify.verifyTarget(USER, 'email', '000001')).toEqual({ status: 'rejected' });
    expect(await notify.verifyTarget(USER, 'email', '000002')).toEqual({
      status: 'refused',
      code: 'channel.verify_rate_limited',
    });
  });
});

describe('NOTIFY_OUT_OF_APP_ENABLED=false kill-switch', () => {
  class RecordingEmail implements NotificationChannel {
    readonly channel = 'email' as const;
    readonly unavailableReason = null;
    readonly sent: OutboundMessage[] = [];
    async deliver(message: OutboundMessage) {
      this.sent.push(message);
      return { reference: `ref-${this.sent.length}` };
    }
  }

  it('refuses channel.disabled across registerTarget and status GatewayMailer', async () => {
    const email = new RecordingEmail();
    const registry = new ChannelRegistry(
      [
        new InAppChannel(),
        email,
        new UnconfiguredChannel('push', ['NOTIFY_PUSH_GATEWAY_URL', 'NOTIFY_PUSH_GATEWAY_TOKEN']),
        new UnconfiguredChannel('sms', ['NOTIFY_SMS_GATEWAY_URL', 'NOTIFY_SMS_GATEWAY_TOKEN']),
      ] as never,
      [],
      false,
    );
    expect(registry.status().find((s) => s.channel === 'email')?.reason).toBe('channel.disabled');

    const targets = new MemoryTargetStore();
    const deliveries = new MemoryDeliveryStore();
    const dispatcher = new NotificationDispatcher(registry, targets, deliveries, {
      maxAttempts: 3,
      outOfAppEnabled: false,
    } as never);
    const notify = new NotifyService(
      new MemoryNotifyStore(),
      { fanoutEnabled: true, verifyTtlMinutes: 15, verifyCodePepper: 'test-pepper-0123456789' } as never,
      { targets, deliveries, channels: registry, dispatcher } as never,
    );

    const reg = await notify.registerTarget({
      userId: 'u1',
      channel: 'email',
      address: 'u1@example.com',
      locale: 'en',
    } as never);
    expect(reg).toMatchObject({ status: 'refused', code: 'channel.disabled' });

    const mailer = openStatusMailer({
      appEnv: 'prod',
      transport: undefined,
      outboxPath: undefined,
      email: registry.get('email'),
      publicOrigin: 'https://status.example.com',
    } as never);
    const statusMail = await mailer.send({
      to: 'sub@example.com',
      subject: 'TEST incident',
      text: 'TEST body',
      key: 'n1:s1:email',
    } as never);
    expect(statusMail).toEqual({ status: 'refused', code: 'channel.disabled' });
    expect(email.sent).toEqual([]);
  });
});

describe('verify-code pepper', () => {
  const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(TEST_NOW_MS);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const PEPPER = 'test-verify-pepper';
  const OTHER_PEPPER = 'other-verify-pepper';

  const USER = '11111111-1111-4111-8111-111111111111';

  class CapturingTargetStore extends MemoryTargetStore {
    hashes: string[] = [];

    override async upsert(input: UpsertTargetInput) {
      this.hashes.push(input.verifyTokenHash);
      return super.upsert(input);
    }
  }

  class RecordingChannel implements NotificationChannel {
    readonly channel = 'email' as const;
    readonly unavailableReason = null;
    readonly bodies: string[] = [];

    async deliver(message: OutboundMessage): Promise<DeliveryReceipt> {
      this.bodies.push(message.body);
      return { reference: 'ref-1' };
    }
  }

  function codeFrom(body: string): string {
    const match = body.match(/\b(\d{6})\b/);
    if (!match?.[1]) throw new Error('confirmation body has no six-digit code');
    return match[1];
  }

  function make(targets: CapturingTargetStore, channel: RecordingChannel, extra: Record<string, unknown> = {}) {
    const store = new MemoryNotifyStore();
    const deliveries = new MemoryDeliveryStore();
    const channels = new ChannelRegistry([
      new InAppChannel(),
      channel,
      new UnconfiguredChannel('push', ['NOTIFY_PUSH_GATEWAY_URL', 'NOTIFY_PUSH_GATEWAY_TOKEN']),
      new UnconfiguredChannel('sms', ['NOTIFY_SMS_GATEWAY_URL', 'NOTIFY_SMS_GATEWAY_TOKEN']),
    ]);
    const dispatcher = new NotificationDispatcher(channels, targets, deliveries, {
      maxAttempts: 3,
      outOfAppEnabled: true,
      liveSignIns: async () => 'unknown',
      takenBackAt: async () => null,
    });
    const notify = new NotifyService(store, { fanoutEnabled: true, verifyTtlMinutes: 15, ...extra } as NotifyServiceOptions, {
      targets,
      deliveries,
      channels,
      dispatcher,
    });
    return notify;
  }

  const registerInput = { userId: USER, channel: 'email' as const, address: 'a@b.c', locale: 'en' };

  it('stores HMAC-SHA256 keyed by the pepper, not a bare SHA-256 of the code', async () => {
    const targets = new CapturingTargetStore();
    const channel = new RecordingChannel();
    const notify = make(targets, channel, { verifyCodePepper: PEPPER });

    const outcome = await notify.registerTarget(registerInput);
    expect(outcome.status).toBe('sent');

    const code = codeFrom(channel.bodies[0]!);
    const bare = createHash('sha256').update(code).digest('hex');
    const keyed = createHmac('sha256', PEPPER).update(code).digest('hex');
    expect(targets.hashes.at(-1)).not.toBe(bare);
    expect(targets.hashes.at(-1)).toBe(keyed);
    expect(await notify.verifyTarget(USER, 'email', code)).toEqual({ status: 'verified' });
  });

  it('does not verify a bare hash or a digest made with a different pepper', async () => {
    const targets = new CapturingTargetStore();
    const channel = new RecordingChannel();
    const issued = make(targets, channel, { verifyCodePepper: PEPPER });
    const outcome = await issued.registerTarget(registerInput);
    expect(outcome.status).toBe('sent');

    const code = codeFrom(channel.bodies[0]!);
    const other = make(targets, channel, { verifyCodePepper: OTHER_PEPPER });
    expect(await other.verifyTarget(USER, 'email', code)).toEqual({ status: 'rejected' });

    const bare = createHash('sha256').update(code).digest('hex');
    await targets.upsert({
      userId: USER,
      channel: 'email',
      address: 'a@b.c',
      locale: 'en',
      verifyTokenHash: bare,
      verifyExpiresAt: new Date(TEST_NOW_MS + 60_000),
    });
    expect(await issued.verifyTarget(USER, 'email', code)).toEqual({ status: 'rejected' });
  });

  it('blank or missing pepper refuses the hash call and writes nothing', async () => {
    for (const extra of [{}, { verifyCodePepper: '' }, { verifyCodePepper: '   ' }]) {
      const targets = new CapturingTargetStore();
      const channel = new RecordingChannel();
      const notify = make(targets, channel, extra);
      await expect(notify.registerTarget(registerInput)).rejects.toMatchObject({ code: 'notify.verify_code_pepper_unset' });
      expect(targets.hashes).toEqual([]);
      expect(await targets.list(USER)).toEqual([]);
      await expect(notify.verifyTarget(USER, 'email', '000000')).rejects.toMatchObject({ code: 'notify.verify_code_pepper_unset' });
    }
  });
});

describe('what the adapter does when the gateway misbehaves', () => {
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

describe('the first message on a phone', () => {
  // Catches: a first message that reads like a form, or whose digits the page that waits for them can't pick out (`extractVerifyCode`).
  it('shows how we tell them and carries the code as its only number; a mail still asks for the address', () => {
    const push = renderVerification('en', { code: '123456', minutes: 15, push: true });
    expect(push.title).toBe('This is how we tell you');
    expect(push.body.match(/\d+/g)).toEqual(['123456']);
    expect(renderVerification('en', { code: '123456', minutes: 15 })).toMatchObject({
      title: 'Confirm this address',
      body: 'Your confirmation code is 123456. It expires in 15 minutes.',
    });
  });
});
