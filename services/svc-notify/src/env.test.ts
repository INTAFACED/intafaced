import { beforeAll, describe, expect, it } from 'vitest';

const BASE = {
  DATABASE_URL: 'postgres://svc_notify:svc_notify@localhost:5432/intafaced_notify_test',
  DATABASE_POOL_MAX: '10',
  EDGE_PRINCIPAL_SECRET: 'e'.repeat(40),
  SERVICE_NAME: 'svc-notify',
};

const CREDS = {
  NOTIFY_SMS_GATEWAY_URL: 'https://gateway.internal/sms',
  NOTIFY_SMS_GATEWAY_TOKEN: 's'.repeat(24),
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let envSchema: any;

beforeAll(async () => {
  Object.assign(process.env, BASE);
  ({ envSchema } = await import('./env.js'));
});

function parse(over: Record<string, string>) {
  return envSchema.safeParse({ ...BASE, ...over });
}

function messages(result: { success: boolean; error?: { issues: Array<{ message: string }> } }): string {
  return result.error?.issues.map((i) => i.message).join('\n') ?? '';
}


describe('a blank bool is absent and a padded false is off', () => {
  it('does not arm the incident latches when compose leaves them blank', () => {
    for (const blank of ['', ' ', '   ', '\t', '\n']) {
      const result = parse({
        APP_ENV: 'dev',
        NOTIFY_INCIDENT_SILENCE: blank,
        NOTIFY_INCIDENT_ALL_CLEAR: blank,
      });
      expect(result.success, JSON.stringify(blank)).toBe(true);
      expect(result.data.NOTIFY_INCIDENT_SILENCE, JSON.stringify(blank)).toBe(false);
      expect(result.data.NOTIFY_INCIDENT_ALL_CLEAR, JSON.stringify(blank)).toBe(false);
    }
  });

  it('does not leave sending on when fan-out or out-of-app is a padded false', () => {
    for (const padded of [' false ', 'false ', ' false', '\tfalse\n', ' FALSE ']) {
      const result = parse({
        APP_ENV: 'dev',
        NOTIFY_FANOUT_ENABLED: padded,
        NOTIFY_OUT_OF_APP_ENABLED: padded,
      });
      expect(result.success, JSON.stringify(padded)).toBe(true);
      expect(result.data.NOTIFY_FANOUT_ENABLED, JSON.stringify(padded)).toBe(false);
      expect(result.data.NOTIFY_OUT_OF_APP_ENABLED, JSON.stringify(padded)).toBe(false);
    }
  });

  it('still enables a flag on an explicit true', () => {
    for (const on of ['true', ' true ', 'TRUE']) {
      const result = parse({
        APP_ENV: 'dev',
        NOTIFY_INCIDENT_SILENCE: on,
        NOTIFY_INCIDENT_ALL_CLEAR: on,
        NOTIFY_FANOUT_ENABLED: on,
        NOTIFY_OUT_OF_APP_ENABLED: on,
      });
      expect(result.success, JSON.stringify(on)).toBe(true);
      expect(result.data.NOTIFY_INCIDENT_SILENCE, JSON.stringify(on)).toBe(true);
      expect(result.data.NOTIFY_INCIDENT_ALL_CLEAR, JSON.stringify(on)).toBe(true);
      expect(result.data.NOTIFY_FANOUT_ENABLED, JSON.stringify(on)).toBe(true);
      expect(result.data.NOTIFY_OUT_OF_APP_ENABLED, JSON.stringify(on)).toBe(true);
    }
  });
});



describe('the two settings may not disagree about whether messages go out', () => {


  it('refuses prod when a required channel is wired, out-of-app is on, and fan-out is off', () => {
    const result = parse({
      APP_ENV: 'prod',
      NOTIFY_REQUIRED_CHANNELS: 'sms',
      NOTIFY_OUT_OF_APP_ENABLED: 'true',
      NOTIFY_FANOUT_ENABLED: 'false',
      ...CREDS,
    });
    expect(result.success).toBe(false);
    expect(messages(result)).toMatch(/NOTIFY_FANOUT_ENABLED is off/);
    expect(messages(result)).toMatch(/insert no inbox rows/);
  });

  it('still allows fan-out off when nothing is required — the kill-switch is not itself a contradiction', () => {
    expect(
      parse({
        APP_ENV: 'prod',
        NOTIFY_REQUIRED_CHANNELS: 'none',
        NOTIFY_OUT_OF_APP_ENABLED: 'true',
        NOTIFY_FANOUT_ENABLED: 'false',
      }).success,
    ).toBe(true);
  });
});
