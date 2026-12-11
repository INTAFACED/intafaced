import type { ModuleId } from './modules.js';

export const DROPS = ['0', 'I', 'II', 'III', 'IV', 'V'] as const;
export type Drop = (typeof DROPS)[number];

/**
 * Exported, because comparing two drops is something callers legitimately need
 * and the obvious workaround is a trap: `'0' | 'I' | 'II' | 'III' | 'IV' | 'V'`
 * happens to sort correctly lexicographically, right up until someone adds
 * drop 'VI' — which sorts before 'V'.
 */
export const DROP_ORDER: Readonly<Record<Drop, number>> = { '0': 0, I: 1, II: 2, III: 3, IV: 4, V: 5 };

export function compareDrops(a: Drop, b: Drop): number {
  return DROP_ORDER[a] - DROP_ORDER[b];
}

export const DROP_NAMES: Readonly<Record<Drop, string>> = {
  '0': 'Tease',
  I: 'Blueprint',
  II: 'Lobby preview',
  III: 'Soft launch',
  IV: 'Public drop',
  V: 'Seasons',
};

export type FlagEnforcement =
  | { readonly kind: 'none' }
  | { readonly kind: 'service-env'; readonly service: string; readonly envVar: string }
  | { readonly kind: 'operator-api'; readonly service: string; readonly envVar: string; readonly surface: string }
  | { readonly kind: 'request-path'; readonly service: string; readonly envVar: string; readonly surface: string };

export const NOT_ENFORCED: FlagEnforcement = { kind: 'none' };

function serviceEnv(service: string, envVar: string): FlagEnforcement {
  return { kind: 'service-env', service, envVar };
}

function operatorApi(service: string, envVar: string, surface: string): FlagEnforcement {
  return { kind: 'operator-api', service, envVar, surface };
}

function requestPath(service: string, envVar: string, surface: string): FlagEnforcement {
  return { kind: 'request-path', service, envVar, surface };
}

export interface FlagDef {
  readonly key: string;
  readonly module: ModuleId;
  readonly drop: Drop | null;
  readonly description: string;
  readonly enforcement: FlagEnforcement;
}

function def(key: string, module: ModuleId, drop: Drop | null, description: string, enforcement: FlagEnforcement): FlagDef {
  return { key, module, drop, description, enforcement };
}

export const FLAG_REGISTRY: readonly FlagDef[] = [
  def(
    'waitlist.enabled',
    'core-ops',
    '0',
    'Waitlist capture + referral queue',
    requestPath('svc-identity', 'INTAFACED_FLAG_WAITLIST_ENABLED', 'requireWaitlist().enroll'),
  ),
  def(
    'referral.queue',
    'core-ops',
    '0',
    'Referral position mechanics',
    requestPath('svc-identity', 'INTAFACED_FLAG_REFERRAL_QUEUE', 'requireWaitlist().position'),
  ),
  def('mining.testnet', 'mining-pool', '0', 'PoW pool in testnet mode', NOT_ENFORCED),

  def('blueprint.onboarding', 'blueprint', 'I', 'Identity Blueprint onboarding session', NOT_ENFORCED),
  def('blueprint.cardShare', 'blueprint', 'I', 'Blueprint card render + share', NOT_ENFORCED),
  def('launch.foundingBadges', 'launch', 'I', 'Founding badge NFT mint', NOT_ENFORCED),
  def('token.paperPublished', 'token', 'I', 'Token paper public', NOT_ENFORCED),

  def('academy.inviteLobbies', 'academy', 'II', 'Invite-only preview lobbies', NOT_ENFORCED),
  def('mining.mainnet', 'mining-pool', 'II', 'PoW pool on mainnet', NOT_ENFORCED),
  def('bank.cardWaitlist', 'bank', 'II', 'Card waitlist capture', NOT_ENFORCED),

  def('identity.rankedWaves', 'identity', 'III', 'Ranked onboarding waves', NOT_ENFORCED),
  def('launch.memeFactory', 'launch', 'III', 'Meme factory one-click launches', NOT_ENFORCED),
  def('edge.gateway', 'edge', 'I', 'Public API gateway accepts traffic', NOT_ENFORCED),
  def('dex.routing', 'dex', 'V', 'Protocol Plane DEX — smart order routing', NOT_ENFORCED),
  def('trade.spot', 'trade', 'III', 'Spot order book live', serviceEnv('svc-trade', 'TRADE_SPOT_ENABLED')),
  def('ws.gateway', 'ws', 'III', 'Public market-data websocket fan-out (depth)', serviceEnv('svc-ws', 'WS_GATEWAY_ENABLED')),

  def('platform.open', 'identity', 'IV', 'Fully open registration', NOT_ENFORCED),
  def('token.tge', 'token', 'IV', 'TGE + listing', NOT_ENFORCED),
  def('token.staking', 'token', 'IV', 'Staking live', NOT_ENFORCED),
  def('academy.tournament', 'academy', 'IV', 'Tournament engine', serviceEnv('svc-academy', 'ACADEMY_TOURNAMENT_ENABLED')),

  def('identity.seasonEngine', 'identity', 'V', 'Seasonal XP + ladders', NOT_ENFORCED),
  def('launch.limitedDrops', 'launch', 'V', 'Limited drops', NOT_ENFORCED),

  def(
    'ledger.posting',
    'ledger',
    '0',
    'Ledger accepts posts — OFF freezes all value movement platform-wide',
    operatorApi('svc-ledger', 'LEDGER_POSTING_ENABLED', '/admin/ledger/freeze'),
  ),
  def('ledger.reconciliation', 'ledger', '0', 'Hourly snapshot + replay reconciliation job', NOT_ENFORCED),
  def('matching.engine', 'matching', null, 'Order matching engine accepts orders', serviceEnv('svc-matching', 'MATCHING_ENGINE_ENABLED')),

  def('trade.futures', 'trade', null, 'Perp futures markets', serviceEnv('svc-trade', 'TRADE_FUTURES_ENABLED')),
  def('trade.options', 'trade', null, 'Options markets (v1: full-collateral)', NOT_ENFORCED),
  def('trade.copyTrading', 'trade', null, 'Copy trading + profit share', NOT_ENFORCED),
  def('trade.otc', 'trade', null, 'OTC RFQ desk (staked gate)', NOT_ENFORCED),
  def('pay.payfac', 'pay', null, 'PayFac sub-merchant trees', NOT_ENFORCED),
  def('pay.laneA', 'pay', null, 'Permissionless crypto rails (§24 Lane A)', NOT_ENFORCED),
  def('p2p.sovereignEscrow', 'p2p', null, 'Contract escrow (Protocol Plane)', NOT_ENFORCED),
  def('bank.loans', 'bank', null, 'Collateralised loans', serviceEnv('svc-bank', 'BANK_LOANS_ENABLED')),
  def('bank.cards', 'bank', null, 'Card issuance (ledger half)', serviceEnv('svc-bank', 'BANK_CARDS_ENABLED')),
  def('bank.sovereignCard', 'bank', null, 'Self-custody funded card (§18)', NOT_ENFORCED),
  def('protocol.smartAccounts', 'protocol', null, 'Passkey smart accounts (§17.4)', serviceEnv('svc-protocol', 'PROTOCOL_RELAY_ENABLED')),
  def('protocol.amm', 'protocol', null, 'AMM pools', NOT_ENFORCED),
  def('protocol.lending', 'protocol', null, 'On-chain lending markets', NOT_ENFORCED),
  def('chain.mainnet', 'chain', null, 'INTACHAIN mainnet', NOT_ENFORCED),
  def('bridge.enabled', 'bridge', null, 'Fiat ↔ Protocol plane bridge', NOT_ENFORCED),
  def('launch.rwa', 'launch', null, 'RWA issuance (licence-gated, §13)', NOT_ENFORCED),
  def('agents.premiumTiers', 'agents', null, 'Metered premium agent tiers', NOT_ENFORCED),

  def('market.listings', 'market', null, 'Vendor marketplace open for listings and purchases', NOT_ENFORCED),
  def('market.vendorApplications', 'market', null, 'Accepting new vendor applications', NOT_ENFORCED),
  def('indexer.ingest', 'indexer', null, 'Chain → Postgres read-model ingestion', serviceEnv('svc-indexer', 'INDEXER_INGEST_ENABLED')),
  def('notify.fanout', 'notify', 'III', 'In-app notification fan-out from bus events', serviceEnv('svc-notify', 'NOTIFY_FANOUT_ENABLED')),
  def('support.desk', 'support', 'V', 'Support tickets + KB desk', NOT_ENFORCED),
  def('execution.houseTenant', 'execution', 'II', 'Sealed house-desk tenancy mechanism (external venues only)', NOT_ENFORCED),
  def('tax.export', 'tax', 'V', 'Per-jurisdiction lot export packs (FIFO/LIFO/HIFO, caller-selected)', NOT_ENFORCED),
  def('quant.sandbox', 'quant', 'V', 'Sandboxed strategy runtime (TypeScript and Python)', NOT_ENFORCED),
  def('campaigns.catalogue', 'campaigns', null, 'Campaign catalogue, participations and the operator desk', NOT_ENFORCED),
];

export const FLAG_KEYS = FLAG_REGISTRY.map((f) => f.key);
export type FlagKey = (typeof FLAG_REGISTRY)[number]['key'];

const BY_KEY = new Map(FLAG_REGISTRY.map((f) => [f.key, f]));

export function enforcementOf(key: string): FlagEnforcement {
  return BY_KEY.get(key)?.enforcement ?? NOT_ENFORCED;
}

export function isEnforced(key: string): boolean {
  return enforcementOf(key).kind !== 'none';
}

export function unenforcedFlags(): FlagDef[] {
  return FLAG_REGISTRY.filter((f) => f.enforcement.kind === 'none');
}

export function enforcedFlags(): FlagDef[] {
  return FLAG_REGISTRY.filter((f) => f.enforcement.kind !== 'none');
}

export function enforcementNote(key: string): string {
  const e = enforcementOf(key);
  switch (e.kind) {
    case 'none':
      return 'Nothing enforces this flag. The capability serves regardless of this state — this row is a launch-plan entry, not a control.';
    case 'service-env':
      return `Enforced by ${e.envVar} on ${e.service}, read once at boot and defaulting to on. It does not follow LAUNCH_DROP or this registry — changing it needs a restart of ${e.service}.`;
    case 'operator-api':
      return `Enforced by ${e.envVar} on ${e.service} at boot, and reachable while running through ${e.surface}. This is the only flag whose capability an operator can stop without a deploy.`;
    case 'request-path':
      return `Enforced on the request path: ${e.service} ${e.surface} calls assertEnabled. Follows LAUNCH_DROP, ${e.envVar}, and the module kill-switch. Off is a named refuse, not a silent open.`;
  }
}

export interface FlagContext {
  readonly drop: Drop;
  readonly overrides?: Readonly<Record<string, boolean>>;
  readonly disabledModules?: readonly ModuleId[];
  readonly env?: Record<string, string | undefined>;
}

export function envVarNameFor(key: string): string {
  return `INTAFACED_FLAG_${key.replace(/[.-]/g, '_').toUpperCase()}`;
}

const ENV_ON = new Set(['1', 'true', 'on', 'yes']);
const ENV_OFF = new Set(['0', 'false', 'off', 'no']);

export function parseFlagEnv(raw: string | undefined | null): boolean | undefined {
  if (raw === undefined || raw === null) return undefined;
  const token = raw.trim().toLowerCase();
  if (token === '') return undefined;
  if (ENV_ON.has(token)) return true;
  if (ENV_OFF.has(token)) return false;
  return false;
}

function envOverride(key: string, env: Record<string, string | undefined>): boolean | undefined {
  return parseFlagEnv(env[envVarNameFor(key)]);
}

export class UnknownFlagError extends Error {
  constructor(key: string) {
    super(`Unknown feature flag "${key}". Declare it in FLAG_REGISTRY (packages/config/src/flags.ts).`);
    this.name = 'UnknownFlagError';
  }
}

export class FlagDisabledError extends Error {
  readonly code: string;
  readonly key: string;
  readonly source: FlagSource;
  readonly reason: string;

  constructor(key: string, explanation: FlagExplanation) {
    const code = explanation.source === 'drop-pending' ? `flag.${key}.drop_pending` : `flag.${key}.disabled`;
    super(`${key} is off (${explanation.source}): ${explanation.reason}`);
    this.name = 'FlagDisabledError';
    this.code = code;
    this.key = key;
    this.source = explanation.source;
    this.reason = explanation.reason;
  }
}

export function isEnabled(key: string, ctx: FlagContext): boolean {
  const flag = BY_KEY.get(key);
  if (!flag) throw new UnknownFlagError(key);

  if (ctx.disabledModules?.includes(flag.module)) return false;

  const explicit = ctx.overrides?.[key];
  if (explicit !== undefined) return explicit;

  const fromEnv = envOverride(key, ctx.env ?? {});
  if (fromEnv !== undefined) return fromEnv;

  if (flag.drop === null) return false;
  return DROP_ORDER[ctx.drop] >= DROP_ORDER[flag.drop];
}

export const WAITLIST_REFERRAL_FLAGS = ['waitlist.enabled', 'referral.queue'] as const;

export function assertEnabled(key: string, ctx: FlagContext): void {
  const explanation = explain(key, ctx);
  if (explanation.enabled) return;
  throw new FlagDisabledError(key, explanation);
}

export function resolveAll(ctx: FlagContext): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const f of FLAG_REGISTRY) out[f.key] = isEnabled(f.key, ctx);
  return out;
}

export type FlagSource =
  | 'kill-switch'
  | 'override'
  | 'env'
  | 'drop'
  | 'drop-pending'
  | 'phase-gated';

export interface FlagExplanation {
  readonly key: string;
  readonly enabled: boolean;
  readonly source: FlagSource;
  readonly reason: string;
  readonly module: ModuleId;
  readonly drop: Drop | null;
  readonly enforcement: FlagEnforcement;
}

export function explain(key: string, ctx: FlagContext): FlagExplanation {
  const flag = BY_KEY.get(key);
  if (!flag) throw new UnknownFlagError(key);

  const base = { key, module: flag.module, drop: flag.drop, enforcement: flag.enforcement };

  if (ctx.disabledModules?.includes(flag.module)) {
    return { ...base, enabled: false, source: 'kill-switch', reason: `module "${flag.module}" is killed by the operator` };
  }

  const explicit = ctx.overrides?.[key];
  if (explicit !== undefined) {
    return { ...base, enabled: explicit, source: 'override', reason: `explicitly overridden ${explicit ? 'on' : 'off'}` };
  }

  const fromEnv = envOverride(key, ctx.env ?? {});
  if (fromEnv !== undefined) {
    return {
      ...base,
      enabled: fromEnv,
      source: 'env',
      reason: `pinned ${fromEnv ? 'on' : 'off'} by ${envVarNameFor(key)}`,
    };
  }

  if (flag.drop === null) {
    return { ...base, enabled: false, source: 'phase-gated', reason: 'gated by build phase, not by the drop clock (§13)' };
  }

  const reached = DROP_ORDER[ctx.drop] >= DROP_ORDER[flag.drop];
  return reached
    ? { ...base, enabled: true, source: 'drop', reason: `drop ${flag.drop} (${DROP_NAMES[flag.drop]}) has been reached` }
    : { ...base, enabled: false, source: 'drop-pending', reason: `waiting for drop ${flag.drop} (${DROP_NAMES[flag.drop]})` };
}

export function explainAll(ctx: FlagContext): FlagExplanation[] {
  return FLAG_REGISTRY.map((f) => explain(f.key, ctx));
}

export function modulesWithoutKillSwitch(allModules: readonly ModuleId[]): ModuleId[] {
  const covered = new Set(FLAG_REGISTRY.map((f) => f.module));
  return allModules.filter((m) => !covered.has(m));
}

export function flagsForModule(module: ModuleId): FlagDef[] {
  return FLAG_REGISTRY.filter((f) => f.module === module);
}

export function flagDef(key: string): FlagDef | undefined {
  return BY_KEY.get(key);
}

export function isCapabilityBuilt(key: string): boolean {
  return isEnforced(key);
}

export type OffReadiness = 'unbuilt' | 'drop-pending' | 'overridden' | 'killed' | 'phase-gated';

export function offReadiness(key: string, ctx: FlagContext): OffReadiness | null {
  const explanation = explain(key, ctx);
  if (explanation.enabled) return null;

  if (!isCapabilityBuilt(key)) return 'unbuilt';

  switch (explanation.source) {
    case 'drop-pending':
      return 'drop-pending';
    case 'kill-switch':
      return 'killed';
    case 'phase-gated':
      return 'phase-gated';
    case 'override':
    case 'env':
      return 'overridden';
    case 'drop':
      return 'drop-pending';
  }
}
