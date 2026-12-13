import { parseFlagEnv } from '@intafaced/config';
import { AUTHORITY_REACH } from '@/lib/console-status';
import { hstsSettings } from '@/lib/security-headers.mjs';

interface SettingDef {
  readonly name: string;
  readonly what: string;
  readonly blocks: string | null;
  readonly blankMeans?: string;
  readonly secret: boolean;
  readonly check?: (raw: string) => string | null;
}

const isInstant = (raw: string) => (Number.isFinite(Date.parse(raw)) ? null : 'Not an ISO-8601 instant, so it is read as absent.');
const isSeconds = (raw: string) =>
  /^\d+(\.\d+)?$/.test(raw) && Number.isFinite(Number(raw)) ? null : 'Not a number of seconds, so it is read as unset.';

const CONSOLE_SETTINGS: readonly SettingDef[] = [
  {
    name: 'EDGE_URL',
    what: 'Where this console reaches the platform (svc-edge).',
    blocks: 'Founder sign-in and every read and control in this console.',
    secret: false,
  },
  {
    name: 'ADMIN_ORIGIN',
    what: 'The address founders open this console at; the session’s origin check.',
    blocks: 'Founder sign-in.',
    secret: false,
  },
  { name: 'ADMIN_SESSION_SECRET', what: 'The key that seals founder sessions.', blocks: 'Founder sign-in.', secret: true },
  {
    name: 'ADMIN_OPERATOR_TOKEN',
    what: 'The deployment’s module operator credential.',
    blocks: `${AUTHORITY_REACH.module} Also the live jurisdiction and compliance queue read.`,
    secret: true,
  },
  {
    name: 'ADMIN_TREASURY_TOKEN',
    what: 'The deployment’s treasury credential.',
    blocks: AUTHORITY_REACH.treasury,
    secret: true,
  },
  {
    name: 'ADMIN_MODULES',
    what: 'Which console modules are switched on.',
    blocks: null,
    blankMeans: 'Every module is on.',
    secret: false,
  },
  {
    name: 'ANALYTICS_REPLICA_CONFIGURED',
    what: 'Whether the analytics read replica is wired for the warehouse read.',
    blocks: 'The warehouse cubes on Operator tools (they refuse rather than show a number).',
    secret: false,
    check: (raw) => (raw === 'true' ? null : 'Only `true` turns the replica read on; any other value leaves it off.'),
  },
  {
    name: 'ANALYTICS_REPLICA_LEDGER_URL',
    what: 'The analytics replica of the ledger.',
    blocks: 'The warehouse cubes on Operator tools.',
    secret: true,
  },
  {
    name: 'ANALYTICS_REPLICA_TRADE_URL',
    what: 'The analytics replica of trade.',
    blocks: 'The warehouse cubes on Operator tools.',
    secret: true,
  },
  {
    name: 'ANALYTICS_REPLICA_IDENTITY_URL',
    what: 'The analytics replica of identity.',
    blocks: 'The warehouse cubes on Operator tools.',
    secret: true,
  },
  {
    name: 'ANALYTICS_REPLICA_LAG_SECONDS',
    what: 'The replica lag the owner accepts.',
    blocks: 'Labelling a warehouse figure as live.',
    secret: false,
    check: isSeconds,
  },
  {
    name: 'ANALYTICS_ETL_WATERMARK_AT',
    what: 'When the warehouse load last completed.',
    blocks: 'Labelling a warehouse figure as live.',
    secret: false,
    check: isInstant,
  },
  {
    name: 'ADMIN_BFF_SHARED_SECRET',
    what: 'A legacy front-door secret; the console only reports whether it is present.',
    blocks: null,
    blankMeans: 'Nothing changes: every page and route checks the founder session on its own.',
    secret: true,
  },
  {
    name: 'LAUNCH_DROP',
    what: 'The launch drop flags resolve at.',
    blocks: null,
    blankMeans: 'Drop 0: every drop-gated flag is off.',
    secret: false,
    check: (raw) =>
      ['0', 'I', 'II', 'III', 'IV', 'V'].includes(raw) ? null : 'Not a drop (0, I, II, III, IV or V); the console refuses to start.',
  },
  {
    name: 'HSTS_MAX_AGE_SECONDS',
    what: 'How long browsers keep this console on HTTPS only (the HSTS stage).',
    blocks: null,
    blankMeans: 'One day (86400 seconds), the first stage.',
    secret: false,
    check: (raw) =>
      hstsSettings({ HSTS_MAX_AGE_SECONDS: raw }).ok ? null : 'Not whole seconds up to two years; the console refuses to start.',
  },
  {
    name: 'HSTS_INCLUDE_SUBDOMAINS',
    what: 'Whether the HSTS stage covers subdomains.',
    blocks: null,
    blankMeans: 'Subdomains are not covered.',
    secret: false,
    check: (raw) => (hstsSettings({ HSTS_INCLUDE_SUBDOMAINS: raw }).ok ? null : 'Only `true` or `false`; the console refuses to start.'),
  },
];

export interface SettingRow {
  readonly name: string;
  readonly what: string;
  readonly state: 'set' | 'blank' | 'invalid';
  readonly value: string | null;
  readonly blocks: string | null;
  readonly blankMeans: string | null;
  readonly problem: string | null;
}

type Env = Readonly<Record<string, string | undefined>>;

export function settingRows(env: Env): readonly SettingRow[] {
  return CONSOLE_SETTINGS.map((def) => {
    const raw = (env[def.name] ?? '').trim();
    const set = raw.length > 0;
    const problem = set && def.check ? def.check(raw) : null;
    const usable = set && problem === null;
    return {
      name: def.name,
      what: def.what,
      state: usable ? 'set' : set ? 'invalid' : 'blank',
      value: set && !def.secret ? raw : null,
      blocks: usable ? null : def.blocks,
      blankMeans: set ? null : (def.blankMeans ?? null),
      problem,
    };
  });
}

export const blockingBlanks = (rows: readonly SettingRow[]): readonly SettingRow[] => rows.filter((r) => r.state !== 'set' && r.blocks);

export interface FlagOverride {
  readonly name: string;
  readonly resolved: 'on' | 'off';
  readonly unrecognised: string | null;
}

export function flagOverrides(flagEnv: Readonly<Record<string, string>>): readonly FlagOverride[] {
  return Object.keys(flagEnv)
    .sort()
    .flatMap((name) => {
      const raw = flagEnv[name] ?? '';
      const pin = parseFlagEnv(raw);
      if (pin === undefined) return [];
      const known = ['1', 'true', 'on', 'yes', '0', 'false', 'off', 'no'].includes(raw.trim().toLowerCase());
      return [{ name, resolved: pin ? 'on' : 'off', unrecognised: known ? null : raw }];
    });
}

export const STAFF_COUNTS_UNWIRED = {
  id: 'settings.staff-counts',
  label: 'Staff by role and recently active',
  reason:
    'No read lists console staff by role with their last activity (OPS-admin-access-03, role counts). Founders are the two identity founders; no count is shown rather than one made up.',
  code: 'ops.settings_read_unavailable',
} as const;
