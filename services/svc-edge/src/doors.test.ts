import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const MOST = 40;
const DOORS = 3;

/** A new connection every time, so that the doors take turns. */
const call = (port: number, path: string, method = 'GET', from = '10.0.0.1') =>
  new Promise<{ status: number; body: string; remaining: number }>((yes, no) => {
    const req = http.request({ host: '127.0.0.1', port, path, method, agent: false, headers: { 'x-forwarded-for': from } }, (res) => {
      let body = '';
      res.on('data', (piece) => (body += piece));
      res.on('end', () => yes({ status: res.statusCode ?? 0, body, remaining: Number(res.headers['x-ratelimit-remaining']) }));
    });
    req.on('error', no);
    req.end();
  });
const freePort = () =>
  new Promise<number>((yes) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      server.close(() => yes(port));
    });
  });

/** The real thing: several processes, as `node dist/doors.js` starts them. */
describe('several doors on one port', () => {
  let edge: ChildProcess;
  let port: number;
  const here = mkdtempSync(join(tmpdir(), 'doors-'));
  const killFile = join(here, 'kill.json');
  const said: { pid?: number; msg?: string; part?: string }[] = [];
  const kill = (...modules: string[]) => {
    writeFileSync(`${killFile}.new`, JSON.stringify({ killed: modules.map((module) => ({ module, reason: 'test' })) }));
    renameSync(`${killFile}.new`, killFile);
  };
  const ready = () => said.filter((one) => one.msg === 'svc-edge ready');
  beforeAll(async () => {
    kill();
    port = await freePort();
    edge = spawn(process.execPath, ['--import', 'tsx', 'src/doors.ts'], {
      stdio: ['ignore', 'pipe', 'inherit'],
      env: {
        PATH: process.env.PATH,
        APP_ENV: 'test',
        EDGE_DOORS: String(DOORS),
        HTTP_HOST: '127.0.0.1',
        HTTP_PORT: String(port),
        JWT_ACCESS_SECRET: 'a'.repeat(48),
        EDGE_PRINCIPAL_SECRET: 'b'.repeat(48),
        EDGE_RATE_LIMIT_MAX: String(MOST),
        EDGE_RATE_LIMIT_WINDOW_MS: '3600000',
        EDGE_BODY_LIMIT_BYTES: '1048576',
        EDGE_TRUST_PROXY: '127.0.0.1',
        EDGE_KILL_STATE_PATH: killFile,
        EDGE_COMPLIANCE_QUEUE_PATH: join(here, 'queue.json'),
        EDGE_RECONCILE_LAST_PATH: join(here, 'last.json'),
        TRADE_URL: 'http://127.0.0.1:9',
      },
    });
    let rest = '';
    edge.stdout!.on('data', (piece) => {
      const lines = `${rest}${piece}`.split('\n');
      rest = lines.pop()!;
      for (const line of lines) if (line.startsWith('{')) said.push(JSON.parse(line));
    });
    await vi.waitFor(() => expect(ready()).toHaveLength(DOORS + 1), { timeout: 60_000, interval: 100 });
  }, 70_000);
  afterAll(() => {
    edge.kill('SIGTERM');
    rmSync(here, { recursive: true, force: true });
  });

  // Catches: a limit that every process counts for itself, so that one address may ask as many times more as there are processes.
  it('one address gets its calls once, from all of them together', async () => {
    const answers = await Promise.all(Array.from({ length: MOST + 25 }, () => call(port, '/api/nowhere')));
    expect(answers.filter(({ status }) => status === 404)).toHaveLength(MOST);
    expect(answers.filter(({ status }) => status === 429)).toHaveLength(25);
    expect(new Set(answers.map(({ remaining }) => remaining)).size).toBe(MOST);
    expect((await call(port, '/api/nowhere', 'GET', '10.0.0.2')).status).toBe(404);
    const answered = () => new Set(said.filter((one) => one.msg === 'request completed').map((one) => one.pid));
    await expect.poll(() => answered().size, { timeout: 5_000 }).toBeGreaterThan(1);
  });

  // Catches: a door that goes on sending orders after an operator has stopped them, because only one process heard of it.
  it('what an operator stops is stopped at every door with the next call', async () => {
    const orders = (from: string) =>
      Promise.all(Array.from({ length: 12 }, () => call(port, '/api/v1/venue/submit', 'POST', from).then(({ body }) => JSON.parse(body))));
    const refused = 'edge.module_killed';
    expect((await orders('10.0.1.1')).filter(({ code }) => code === refused)).toHaveLength(0);
    kill('trade');
    expect((await orders('10.0.1.2')).map(({ code }) => code)).toEqual(Array.from({ length: 12 }, () => refused));
    kill();
    expect((await orders('10.0.1.3')).filter(({ code }) => code === refused)).toHaveLength(0);
  });

  it('the operators’ part is on its own port alone, and the figures of all doors are one', async () => {
    expect((await call(port, '/admin/kill-switches', 'GET', '10.0.2.1')).status).toBe(404);
    expect((await call(port + 1, '/admin/kill-switches', 'GET', '10.0.2.1')).status).toBe(401);
    const counted = async () =>
      (await call(port, '/metrics', 'GET', '10.0.2.2')).body
        .split('\n')
        .filter((line) => line.startsWith('intafaced_http_requests_total') && line.includes('module="trade"'))
        .reduce((all, line) => all + Number(line.split(' ').at(-1)), 0);
    const before = await counted();
    await Promise.all(Array.from({ length: 9 }, () => call(port, '/api/v1/venue/status', 'GET', '10.0.2.3')));
    expect(await counted()).toBe(before + 9);
  });

  // Catches: a crash that gives everybody a fresh limit, or that takes the address off the net.
  it('one door that dies is replaced, and nobody’s calls are forgotten', async () => {
    const door = ready().find((one) => one.part === 'public')!;
    process.kill(door.pid!, 'SIGKILL');
    await expect.poll(() => ready().length, { timeout: 30_000 }).toBe(DOORS + 2);
    expect((await call(port, '/api/nowhere')).status).toBe(429);
  });
});
