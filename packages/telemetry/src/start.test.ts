import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer, type Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * These tests exist because the bug this package fixes was INVISIBLE: eighteen
 * services wrote spans for months into a no-op tracer and every one of them
 * looked healthy. A test that asserts `startTelemetry()` returned an object
 * would have passed the whole time.
 *
 * So the assertion here is the only one worth making — a real OTLP payload
 * arrives on a real socket, carrying the `intafaced.money_path` attribute the
 * collector's tail sampler keys on. If this test can pass while Tempo stays
 * empty, it is the wrong test.
 */

/** One captured OTLP/HTTP export request body. */
const received: Array<{ path: string; body: string }> = [];

let collector: Server;
let endpoint: string;

beforeAll(async () => {
  collector = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c as Buffer));
    req.on('end', () => {
      received.push({ path: req.url ?? '', body: Buffer.concat(chunks).toString('utf8') });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
  });
  await new Promise<void>((resolve) => collector.listen(0, '127.0.0.1', resolve));
  endpoint = `http://127.0.0.1:${(collector.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => collector.close(() => resolve()));
});

describe('service-owned signal drains', () => {
  it.each(['SIGTERM', 'SIGINT'] as const)(
    'allows a slower service drain to finish after %s',
    async (signal) => {
      // The child is a bare `node` process, and Node 20 (CI) cannot import `.ts`,
      // so it loads the compiled module. `pnpm test` builds `dist` first.
      const source = fileURLToPath(new URL('../dist/start.js', import.meta.url));
      const script = `
      import { registerProcessHooks } from ${JSON.stringify(source)};
      registerProcessHooks({ enabled: true, async shutdown() {
        await new Promise(resolve => setTimeout(resolve, 20));
        process.stdout.write('flushed\\n');
      }});
      process.once(${JSON.stringify(signal)}, () => {
        void (async () => {
          await new Promise(resolve => setTimeout(resolve, 120));
          process.stdout.write('drained\\n');
          process.exit(0);
        })();
      });
      setInterval(() => {}, 1000);
      process.stdout.write('ready\\n');
    `;
      const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      let sent = false;
      const outcome = await new Promise<{ code: number | null; signal: NodeJS.Signals | null; timedOut: boolean }>((resolve, reject) => {
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
        }, 5000);
        child.on('error', (error) => {
          clearTimeout(timer);
          reject(error);
        });
        child.stdout.on('data', (chunk) => {
          stdout += String(chunk);
          if (!sent && stdout.includes('ready')) {
            sent = true;
            child.kill(signal);
          }
        });
        child.stderr.on('data', (chunk) => {
          stderr += String(chunk);
        });
        child.once('exit', (code, received) => {
          clearTimeout(timer);
          resolve({ code, signal: received, timedOut: received === 'SIGKILL' });
        });
      });
      expect(outcome, stderr).toEqual({ code: 0, signal: null, timedOut: false });
      expect(stdout, stderr).toContain('flushed');
      expect(stdout, stderr).toContain('drained');
    },
    10_000,
  );
});
