import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { productionPostureIssues } from '@intafaced/config';
import { serviceAuthHeaders, serviceAuthHeadersForBody } from '@intafaced/contracts';

import { bootTrade, type BootRecord, type BootedTrade } from './__tests__/entry.js';
import { LOCAL_TEST_TAPE_RETIME_PATH } from './spot/local-test-tape-routes.js';
import { TEST_AGE_PATH } from './test-age-door.js';

const BOOT_MS = 180_000;
const SECRET = process.env.INTERNAL_SERVICE_SECRET!;
const FEE_SCHEDULE = JSON.stringify({ published: true, version: 'boot-test', makerBps: '10', takerBps: '20' });

const SPY = {
  './spot/trade-service.js': ['TradeService'],
  './futures/position-service.js': ['PositionService'],
  './otc/otc-service.js': ['OtcDeskService'],
  './spot/email-proof.js': ['createEmailProofClient'],
  './spot/affiliate-accrue.js': ['createAffiliateAccrueClient'],
  './spot/affiliate-payout.js': ['createAffiliatePayoutClient'],
  './spot/order-preview-rest.js': ['registerSpotOrderPreviewRest'],
  './algo/algo-jobs.js': ['startAlgoJobs'],
  './mm/seed-jobs.js': ['startMmSeedJobs'],
  './spot/options-exercise-jobs.js': ['startOptionsExerciseJobs'],
} as const;

const ON = {
  INTERNAL_SERVICE_BODY_BIND: 'accept-both',
  TRADE_ALGO_ENABLED: 'true',
  TRADE_ALGO_JOBS_ENABLED: 'true',
  TRADE_MM_SEED_ENABLED: 'true',
  TRADE_OPTIONS_JOBS_ENABLED: 'true',
  TRADE_OPTIONS_SETTLEMENT_FIXING: 'TEST owner fixing source',
  TRADE_CONVERT_QUOTE_TTL_MS: '15000',
  TRADE_FEE_SCHEDULE: FEE_SCHEDULE,
  TEST_AGE_DOOR: 'on',
  TRADE_LOCAL_TEST_TAPE_RETIME: 'on',
  APP_ENV: 'test',
};
const OFF = {
  INTERNAL_SERVICE_BODY_BIND: 'require',
  TRADE_ALGO_ENABLED: 'false',
  TRADE_ALGO_JOBS_ENABLED: 'false',
  TRADE_MM_SEED_ENABLED: 'false',
  TRADE_OPTIONS_JOBS_ENABLED: 'false',
  TRADE_OPTIONS_SETTLEMENT_FIXING: undefined,
  TRADE_CONVERT_QUOTE_TTL_MS: undefined,
  TRADE_FEE_SCHEDULE: undefined,
  TEST_AGE_DOOR: undefined,
  TRADE_LOCAL_TEST_TAPE_RETIME: undefined,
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
  INTERNAL_SERVICE_SECRET: 'boot-refusal-service-value-not-a-real-key-0123456789',
};

let on: BootedTrade;
let off: BootedTrade;

function stopJobs(boot: BootedTrade): void {
  for (const name of ['startAlgoJobs', 'startMmSeedJobs', 'startOptionsExerciseJobs']) {
    for (const handle of (boot.results[name] ?? []) as Array<{ stop(): void }>) handle.stop();
  }
}

beforeAll(async () => {
  on = await bootTrade(ON, { spy: SPY });
  stopJobs(on);
  off = await bootTrade(OFF, { spy: SPY });
  stopJobs(off);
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

describe('the TEST doors open only from the boot flag, read before the database', () => {
  it(
    'reads TEST_AGE_DOOR before opening the database, mounts the door once, and opens it only from that read',
    async () => {
      const age = { subject: 'otc-quote', id: 'none', ms: 60_000 };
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

  it(
    'checks the tape retime flag before opening the database, and registers the route only when it is on',
    async () => {
      expect((await servicePost(off, LOCAL_TEST_TAPE_RETIME_PATH, {}, 'bound')).status).toBe(404);
      expect((await servicePost(on, LOCAL_TEST_TAPE_RETIME_PATH, {}, 'none')).status).toBe(401);

      const record: BootRecord = { poolsOpened: 0, queries: [], calls: {}, results: {} };
      await expect(bootTrade({ ...OFF, ...PRODUCTION, TRADE_LOCAL_TEST_TAPE_RETIME: 'on' }, { record })).rejects.toThrow(
        /refused unless APP_ENV is dev or test/,
      );
      expect(record.poolsOpened).toBe(0);
    },
    BOOT_MS,
  );
});
