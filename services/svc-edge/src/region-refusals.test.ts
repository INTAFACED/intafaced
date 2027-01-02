import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { afterEach, expect, it, vi } from 'vitest';
import { SANCTIONS_REGIONS_ENV, SANCTIONS_SOURCE_ENV } from '@intafaced/config';
import { registerGeoBlockGuard } from './control-plane.js';
import { GEO_BLOCK_HIT_CODE } from './geo-block.js';
import { RegionRefusals } from './region-refusals.js';

const made: string[] = [];
const folder = () => {
  const dir = mkdtempSync(join(tmpdir(), 'refusals-'));
  made.push(dir);
  return dir;
};
afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const linesOf = (file: string): unknown[] =>
  readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as unknown);

it('a refused country is written down once a minute, for its owner alone, and who asked is not', async () => {
  vi.stubEnv('APP_ENV', 'test');
  vi.stubEnv(SANCTIONS_REGIONS_ENV, 'QZ:TEST-REASON-stand-in');
  vi.stubEnv(SANCTIONS_SOURCE_ENV, 'TEST-SOURCE-stand-in');
  vi.stubEnv('DEFAULT_REGION', 'QZ');
  const dir = join(folder(), 'kept');
  const kept = new RegionRefusals(dir, (err) => {
    throw err;
  });
  const app = Fastify();
  registerGeoBlockGuard(app, kept);
  app.all('/api/*', async () => ({ ok: true }));
  for (let i = 0; i < 3; i++) await app.inject({ url: '/api/trade/health?email=somebody', headers: { authorization: 'Bearer planted' } });
  vi.stubEnv('DEFAULT_REGION', 'DE');
  expect((await app.inject('/api/trade/health')).statusCode).toBe(200);
  await app.close();

  const [file, ...more] = readdirSync(dir);
  expect(more).toEqual([]);
  expect(statSync(join(dir, file ?? '')).mode & 0o777).toBe(0o600);
  const lines = linesOf(join(dir, file ?? '')) as { times: number }[];
  expect(lines.reduce((n, line) => n + line.times, 0)).toBe(3);
  for (const line of lines) {
    expect(Object.keys(line).sort()).toEqual(['at', 'code', 'region', 'requestId', 'times']);
    expect(line).toMatchObject({ region: 'QZ', code: GEO_BLOCK_HIT_CODE });
  }
});

it('a minute that is still running waits, and what could not be written is written the next time', async () => {
  const dir = join(folder(), 'kept');
  const failed = vi.fn();
  const kept = new RegionRefusals(dir, failed);
  const at = new Date('2027-01-02T10:00:30Z');
  kept.note({ at, region: 'QZ', code: 'x', requestId: 'one' });
  await kept.flush(at);
  expect(() => readdirSync(dir)).toThrow();

  writeFileSync(dir, 'in the way');
  await kept.flush(new Date('2027-01-02T10:01:00Z'));
  expect(failed).toHaveBeenCalledOnce();
  rmSync(dir);
  await kept.flush(new Date('2027-01-02T10:02:00Z'));
  await kept.flush('everything');
  expect(linesOf(join(dir, '2027-01-02.jsonl'))).toEqual([
    { at: '2027-01-02T10:00:00Z', region: 'QZ', code: 'x', requestId: 'one', times: 1 },
  ]);
});
