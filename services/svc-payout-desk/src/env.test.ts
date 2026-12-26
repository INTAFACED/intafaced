import { randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readSettings } from './env.js';

afterEach(() => vi.unstubAllEnvs());

/** Every setting that has no default, with a value. */
function settings(): { set: Record<string, string>; undo: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'payout-desk-keys-'));
  const file = join(dir, 'keys.json');
  writeFileSync(file, JSON.stringify({ serverSecret: 'x'.repeat(32) }));
  const set = {
    // With a password nobody has published: otherwise it is refused outside of tests, before our own settings are read.
    DATABASE_URL: `postgres://nobody:${randomUUID()}@127.0.0.1:1/none`,
    PAYOUT_DESK_CONTRACT: `0x${'12'.repeat(20)}`,
    PAYOUT_DESK_PAID_AFTER_SECONDS: '3',
    PAYOUT_DESK_MAX_PEOPLE: '400',
    PAYOUT_DESK_MAX_USDC_PER_PERSON: '1',
    PAYOUT_DESK_MAX_USDC_PER_PAYOUT: '1',
    PAYOUT_DESK_SECRET_FILE: file,
    PAYOUT_DESK_RPC_URL: 'https://node.example',
    PAYOUT_DESK_SIGN_IN_REQUESTS_PER_HOUR: '20',
    PAYOUT_DESK_NEW_DESKS_PER_DAY: '3',
  };
  // Only what stands here counts: the computer that runs this can have addresses of its own set, and those are refused outside of tests.
  for (const name of Object.keys(process.env)) if (/_URL$|^PAYOUT_DESK_/.test(name)) vi.stubEnv(name, undefined);
  for (const [name, value] of Object.entries(set)) vi.stubEnv(name, value);
  return { set, undo: () => rmSync(dir, { recursive: true, force: true }) };
}

it('how old a final block must be: ten minutes, and only a test or the local desk can say less', () => {
  const { undo } = settings();
  try {
    vi.stubEnv('APP_ENV', 'staging');
    expect(readSettings().settings.finalSeconds).toBe(600);
    vi.stubEnv('PAYOUT_DESK_TEST_FINAL_SECONDS', '0');
    expect(() => readSettings()).toThrow('payout_desk.test_setting_refused');
    vi.stubEnv('APP_ENV', 'test');
    expect(readSettings().settings.finalSeconds).toBe(0);
    // Longer than a block needs to become final: nothing would ever be over. Said at the start, and in every environment.
    for (const [seconds, answer] of [
      ['600', null],
      ['601', 'payout_desk.paid_after_too_long'],
      ['3600', 'payout_desk.paid_after_too_long'],
    ] as const) {
      vi.stubEnv('PAYOUT_DESK_PAID_AFTER_SECONDS', seconds);
      if (answer === null) expect(readSettings().settings.paidAfterSeconds).toBe(600);
      else expect(() => readSettings()).toThrow(answer);
    }
  } finally {
    undo();
  }
});

it.each([
  ['PAYOUT_DESK_RPC_URL', 'payout_desk.node_unset'],
  ['PAYOUT_DESK_CONTRACT', 'payout_desk.contract_unset'],
  ['PAYOUT_DESK_PAID_AFTER_SECONDS', 'payout_desk.paid_after_unset'],
  ['PAYOUT_DESK_MAX_PEOPLE', 'payout_desk.limits_unset'],
  ['PAYOUT_DESK_MAX_USDC_PER_PERSON', 'payout_desk.limits_unset'],
  ['PAYOUT_DESK_MAX_USDC_PER_PAYOUT', 'payout_desk.limits_unset'],
  ['PAYOUT_DESK_SECRET_FILE', 'payout_desk.secret_unset'],
  ['PAYOUT_DESK_SIGN_IN_REQUESTS_PER_HOUR', 'payout_desk.caller_limits_unset'],
  ['PAYOUT_DESK_NEW_DESKS_PER_DAY', 'payout_desk.caller_limits_unset'],
])('%s blank: it does not start, and says %s', (name, refusal) => {
  const { undo } = settings();
  try {
    vi.stubEnv('APP_ENV', 'test');
    expect(readSettings().node).toBe('https://node.example');
    vi.stubEnv(name, '');
    expect(() => readSettings()).toThrow(refusal);
  } finally {
    undo();
  }
});

it('from how much on two people approve: blank leaves it to each firm', () => {
  const { undo } = settings();
  try {
    vi.stubEnv('PAYOUT_DESK_TWO_APPROVERS_FROM', '');
    expect(readSettings().settings.limits.twoApproversFrom).toBeNull();
    vi.stubEnv('PAYOUT_DESK_TWO_APPROVERS_FROM', '1000');
    expect(readSettings().settings.limits.twoApproversFrom).toBe(1000n * 10n ** 18n);
    vi.stubEnv('PAYOUT_DESK_TWO_APPROVERS_FROM', '1.000,00');
    expect(() => readSettings()).toThrow('PAYOUT_DESK_TWO_APPROVERS_FROM');
  } finally {
    undo();
  }
});

it('only accounts of INTAFACED: off unless it is switched on, and then it needs the key of their front door', () => {
  const { undo } = settings();
  try {
    vi.stubEnv('APP_ENV', 'staging');
    for (const off of ['', 'off']) {
      vi.stubEnv('PAYOUT_DESK_ACCOUNTS_ONLY', off);
      expect(readSettings().settings.accountsOnly).toBe(false);
    }
    vi.stubEnv('PAYOUT_DESK_ACCOUNTS_ONLY', 'on');
    vi.stubEnv('EDGE_PRINCIPAL_PUBLIC_KEY', '');
    expect(() => readSettings()).toThrow('payout_desk.front_door_key_unset');
    vi.stubEnv('EDGE_PRINCIPAL_PUBLIC_KEY', Buffer.alloc(32, 7).toString('base64url'));
    // Their own check, which has no default for how long a statement may be good.
    expect(() => readSettings()).toThrow('maxLifetimeSeconds');
    vi.stubEnv('EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS', '60');
    vi.stubEnv('EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS', '5');
    expect(readSettings().settings.accountsOnly).toBe(true);
    vi.stubEnv('PAYOUT_DESK_ACCOUNTS_ONLY', 'yes');
    expect(() => readSettings()).toThrow('PAYOUT_DESK_ACCOUNTS_ONLY');
  } finally {
    undo();
  }
});
