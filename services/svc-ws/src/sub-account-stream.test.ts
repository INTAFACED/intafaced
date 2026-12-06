import { createServer, request as httpRequest, type Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { issueAccessToken, type TokenConfig } from '@intafaced/auth';
import { streamTokenAudience } from '@intafaced/contracts/stream-token';
import { TEST_AUTHORITY } from './test-support/authority.js';
import { PrivateOrderHub } from './private/hub.js';
import { createPrivateWebSocketGateway, PRIVATE_STREAM_PATH, type PrivateWebSocketGateway } from './private/gateway.js';
import { DropCopyHub } from './drop-copy/hub.js';
import { createDropCopyWebSocketGateway, DROP_COPY_STREAM_PATH, type DropCopyWebSocketGateway } from './drop-copy/gateway.js';
import type { LiveCredentialPort } from './private/live-credential.js';

const tokens: TokenConfig = {
  secret: 'test-access-secret-at-least-32-chars!!',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};

const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SESSION = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const BOUND_KEY = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const UNBOUND_KEY = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const SUB_ACCOUNT = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

const liveCredential: LiveCredentialPort = {
  async getSession(sessionId) {
    if (sessionId !== SESSION) return null;
    return { id: SESSION, userId: USER, revoked: false };
  },
  async getApiKey(keyId) {
    if (keyId === BOUND_KEY) return { id: BOUND_KEY, userId: USER, revoked: false, accountId: SUB_ACCOUNT };
    if (keyId === UNBOUND_KEY) return { id: UNBOUND_KEY, userId: USER, revoked: false };
    return null;
  },
};

function upgradeStatus(port: number, path: string, headers: Record<string, string> = {}): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        path,
        method: 'GET',
        headers: {
          Connection: 'Upgrade',
          Upgrade: 'websocket',
          'Sec-WebSocket-Version': '13',
          'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
          ...headers,
        },
      },
      (res) => {
        resolve(res.statusCode ?? 0);
        res.resume();
      },
    );
    req.on('upgrade', (_res, socket) => {
      socket.destroy();
      resolve(101);
    });
    req.on('error', reject);
    req.end();
  });
}

async function openAndCollect(
  url: string,
  headers: Record<string, string>,
  onHydratedPublish: () => void,
): Promise<{ opened: boolean; statusCode: number | null; frames: Array<Record<string, unknown>> }> {
  const frames: Array<Record<string, unknown>> = [];
  let opened = false;
  let published = false;
  let statusCode: number | null = null;
  const ws = new WebSocket(url, { headers });
  await new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    ws.on('message', (data) => {
      const frame = JSON.parse(data.toString()) as Record<string, unknown>;
      frames.push(frame);
      if (!published && frame.type === 'snapshot') {
        published = true;
        onHydratedPublish();
        ws.ping();
      }
    });
    ws.on('unexpected-response', (_req, res) => {
      statusCode = res.statusCode ?? null;
      res.resume();
      onHydratedPublish();
      done();
    });
    ws.once('open', () => {
      opened = true;
    });
    ws.once('pong', () => {
      ws.close();
      done();
    });
    ws.once('error', () => done());
    ws.once('close', () => done());
  });
  ws.terminate();
  return { opened, statusCode, frames };
}

describe('sub-account-bound tokens cannot stream the parent owner on /private/stream or /drop-copy/stream', () => {
  let server: Server;
  let port = 0;
  let privateHub: PrivateOrderHub;
  let dropCopyHub: DropCopyHub;
  const closers: Array<{ close: (reason: string) => Promise<void> }> = [];
  const sockets: WebSocket[] = [];

  afterEach(async () => {
    for (const ws of sockets.splice(0)) ws.terminate();
    await Promise.all(closers.splice(0).map((g) => g.close('done')));
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  async function boot(): Promise<void> {
    server = createServer((_req, res) => {
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('no port');
    port = addr.port;
    const log = { info: () => undefined, warn: () => undefined };
    privateHub = new PrivateOrderHub({ highWaterBytes: 1_000_000, maxLagTicks: 5, maxConnections: 10, maxConnectionsPerUser: 10 });
    dropCopyHub = new DropCopyHub({
      highWaterBytes: 1_000_000,
      maxLagTicks: 5,
      maxConnections: 10,
      maxConnectionsPerUser: 10,
      recentLimit: 20,
    });
    dropCopyHub.announceBus(true);
    const common = {
      server,
      heartbeatMs: 30_000,
      log,
      enabled: () => true,
      tokens,
      authority: TEST_AUTHORITY,
      liveCredential,
    };
    closers.push(
      createPrivateWebSocketGateway({ ...common, hub: privateHub }) as PrivateWebSocketGateway,
      createDropCopyWebSocketGateway({ ...common, hub: dropCopyHub }) as DropCopyWebSocketGateway,
    );
  }

  function publishParentOrder(): void {
    privateHub.publish({
      orderId: 'ord-parent-1',
      userId: USER,
      marketId: 'BTC-USDT',
      status: 'open',
      side: 'buy',
      type: 'limit',
      qty: '1',
      filledQty: '0',
      price: '50000',
      clientOrderId: null,
      ts: '2026-12-02T00:00:00.000Z',
    });
  }

  function publishParentExecution(): void {
    dropCopyHub.publishExecution({
      fillId: 'fill-parent-1',
      orderId: 'ord-parent-1',
      userId: USER,
      marketId: 'BTC-USDT',
      side: 'buy',
      liquidity: 'taker',
      price: '50000',
      qty: '0.5',
      quoteAmount: '25000',
      feeAsset: 'USDT',
      feeAmount: '2.5',
      engineSequence: 1,
      ts: '2026-12-02T00:00:00.000Z',
    });
  }

  it('refuses a token carrying sub_account on /private/stream and never delivers parent main-account events', async () => {
    await boot();
    const { token: boundKeyToken } = await issueAccessToken(
      { userId: USER, sessionId: BOUND_KEY, apiKeyId: BOUND_KEY, subAccountId: SUB_ACCOUNT, scopes: ['trade:read'] },
      tokens,
    );
    const { token: boundStreamToken } = await issueAccessToken(
      { userId: USER, sessionId: BOUND_KEY, apiKeyId: BOUND_KEY, subAccountId: SUB_ACCOUNT, scopes: ['trade:read'] },
      { ...tokens, audience: streamTokenAudience(tokens.audience) },
    );
    const { token: subSessionToken } = await issueAccessToken(
      { userId: USER, sessionId: SESSION, subAccountId: SUB_ACCOUNT, scopes: ['trade:read'] },
      tokens,
    );

    const attempt = await openAndCollect(
      `ws://127.0.0.1:${port}${PRIVATE_STREAM_PATH}?access_token=${encodeURIComponent(boundKeyToken)}&channel=orders`,
      { 'x-account-id': SUB_ACCOUNT },
      publishParentOrder,
    );
    expect(attempt.frames.some((f) => f.orderId === 'ord-parent-1')).toBe(false);
    expect(attempt.opened).toBe(false);
    expect(attempt.statusCode).toBe(403);
    expect(attempt.frames).toEqual([]);

    expect(
      await upgradeStatus(port, `${PRIVATE_STREAM_PATH}?access_token=${encodeURIComponent(boundStreamToken)}`, {
        'x-account-id': SUB_ACCOUNT,
      }),
    ).toBe(403);
    expect(await upgradeStatus(port, `${PRIVATE_STREAM_PATH}?access_token=${encodeURIComponent(subSessionToken)}`)).toBe(403);
  });

  it('refuses a token carrying sub_account on /drop-copy/stream and never delivers parent main-account executions', async () => {
    await boot();
    const { token: boundKeyToken } = await issueAccessToken(
      { userId: USER, sessionId: BOUND_KEY, apiKeyId: BOUND_KEY, subAccountId: SUB_ACCOUNT, scopes: ['trade:read'] },
      tokens,
    );
    const { token: subSessionToken } = await issueAccessToken(
      { userId: USER, sessionId: SESSION, subAccountId: SUB_ACCOUNT, scopes: ['trade:read'] },
      tokens,
    );

    const attempt = await openAndCollect(
      `ws://127.0.0.1:${port}${DROP_COPY_STREAM_PATH}?access_token=${encodeURIComponent(boundKeyToken)}`,
      { 'x-account-id': SUB_ACCOUNT },
      publishParentExecution,
    );
    expect(attempt.frames.some((f) => f.fillId === 'fill-parent-1')).toBe(false);
    expect(attempt.opened).toBe(false);
    expect(attempt.statusCode).toBe(403);
    expect(attempt.frames).toEqual([]);

    expect(await upgradeStatus(port, `${DROP_COPY_STREAM_PATH}?access_token=${encodeURIComponent(subSessionToken)}`)).toBe(403);
  });

  it('keeps streaming the owner own events when the token carries no sub_account', async () => {
    await boot();
    const { token: unboundKeyToken } = await issueAccessToken(
      { userId: USER, sessionId: UNBOUND_KEY, apiKeyId: UNBOUND_KEY, scopes: ['trade:read'] },
      tokens,
    );
    const { token: ownerSessionToken } = await issueAccessToken({ userId: USER, sessionId: SESSION, scopes: ['trade:read'] }, tokens);

    const privateFrames: Array<Record<string, unknown>> = [];
    const privateWs = new WebSocket(
      `ws://127.0.0.1:${port}${PRIVATE_STREAM_PATH}?access_token=${encodeURIComponent(unboundKeyToken)}&channel=orders`,
    );
    sockets.push(privateWs);
    privateWs.on('message', (data) => privateFrames.push(JSON.parse(data.toString()) as Record<string, unknown>));
    await vi.waitFor(() => {
      expect(privateFrames.some((f) => f.type === 'ready' && f.channel === 'orders')).toBe(true);
    });
    publishParentOrder();
    await vi.waitFor(() => {
      expect(privateFrames.some((f) => f.channel === 'orders' && f.orderId === 'ord-parent-1')).toBe(true);
    });

    const dropFrames: Array<Record<string, unknown>> = [];
    const dropWs = new WebSocket(`ws://127.0.0.1:${port}${DROP_COPY_STREAM_PATH}?access_token=${encodeURIComponent(ownerSessionToken)}`);
    sockets.push(dropWs);
    dropWs.on('message', (data) => dropFrames.push(JSON.parse(data.toString()) as Record<string, unknown>));
    await vi.waitFor(() => {
      expect(dropFrames.some((f) => f.type === 'ready' && f.channel === 'drop_copy')).toBe(true);
    });
    publishParentExecution();
    await vi.waitFor(() => {
      expect(dropFrames.some((f) => f.type === 'execution' && f.fillId === 'fill-parent-1')).toBe(true);
    });
  });
});
