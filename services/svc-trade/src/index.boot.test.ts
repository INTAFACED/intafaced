import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { productionPostureIssues } from '@intafaced/config';
import { serviceAuthHeaders, serviceAuthHeadersForBody } from '@intafaced/contracts/service-auth';

import { bootTrade, type BootRecord, type BootedTrade } from './__tests__/entry.js';
import { TEST_AGE_PATH } from './test-age-door.js';

const BOOT_MS = 180_000;
const SECRET = process.env.INTERNAL_SERVICE_SECRET!;
const FEE_SCHEDULE = JSON.stringify({ published: true, version: 'boot-test', makerBps: '10', takerBps: '20' });

const ON = {
  INTERNAL_SERVICE_BODY_BIND: 'accept-both',
  TRADE_FEE_SCHEDULE: FEE_SCHEDULE,
  TEST_AGE_DOOR: 'on',
  APP_ENV: 'test',
};
const OFF = {
  INTERNAL_SERVICE_BODY_BIND: 'require',
  TRADE_FEE_SCHEDULE: undefined,
  TEST_AGE_DOOR: undefined,
  APP_ENV: 'test',
};

const RUNNER_DEV_MATERIAL = Object.fromEntries(
  Object.entries(process.env)
    .filter(([key, value]) => typeof value === 'string' && productionPostureIssues({ APP_ENV: 'prod', [key]: value }).length > 0)
    .map(([key]) => [key, undefined]),
);

const PRODUCTION = {
  ...RUNNER_DEV_MATERIAL,
  APP_ENV: 'prod',
  INTAFACED_SCREENING_FAIL_CLOSED: undefined,
  DATABASE_URL: 'postgres://svc_trade@127.0.0.1:5432/intafaced_trade?sslcert=boot-refusal-client.crt',
  EDGE_PRINCIPAL_SECRET: 'boot-refusal-edge-value-not-a-real-key-0123456789',
  S2S_AUTH_MODE: 'keypair',
  INTERNAL_SERVICE_SECRET: 'boot-refusal-service-value-not-a-real-key-0123456789',
};

let on: BootedTrade;
let off: BootedTrade;

beforeAll(async () => {
  on = await bootTrade(ON);
  off = await bootTrade(OFF);
}, BOOT_MS);

afterAll(async () => {
  await on?.close();
  await off?.close();
});

function servicePost(boot: BootedTrade, path: string, body: unknown, sign: 'bound' | 'legacy' | 'none') {
  const payload = JSON.stringify(body);
  const auth =
    sign === 'bound'
      ? serviceAuthHeadersForBody('svc-ops', SECRET, payload)
      : sign === 'legacy'
        ? serviceAuthHeaders('svc-ops', SECRET)
        : {};
  return boot.request(path, { method: 'POST', headers: { 'content-type': 'application/json', ...auth }, body: payload });
}

describe('the TEST door opens only from the boot flag, read before the database', () => {
  it(
    'reads TEST_AGE_DOOR before opening the database, mounts the door once, and opens it only from that read',
    async () => {
      const age = { subject: 'cool-down', id: 'none', ms: 60_000 };
      const closed = await servicePost(off, TEST_AGE_PATH, age, 'bound');
      expect(closed.status).toBe(403);
      expect(await closed.json()).toMatchObject({ error: 'test_age.door_closed' });
      const open = await servicePost(on, TEST_AGE_PATH, age, 'bound');
      expect(open.status).toBe(404);
      expect(await open.json()).toMatchObject({ error: 'test_age.not_found' });

      const record: BootRecord = { poolsOpened: 0, queries: [], calls: {}, results: {} };
      await expect(bootTrade({ ...OFF, ...PRODUCTION, TEST_AGE_DOOR: 'on' }, { record })).rejects.toThrow(/TEST_AGE_DOOR=on/);
      expect(record.poolsOpened).toBe(0);
    },
    BOOT_MS,
  );
});
