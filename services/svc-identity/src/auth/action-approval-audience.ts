import { PROTECTIVE_OPERATOR_APPROVALS } from '@intafaced/contracts/action-approval';
import { factorActor } from './factor-gate.js';

export type ActionAudience = 'founder' | 'operator' | 'self' | 'trade_ops';

const FOUNDER_LEVEL_ACTION_TYPES: readonly string[] = ['edge.kill', 'ledger.freeze', 'ledger.unfreeze'];

export const TRADING_RESTRICT_ACTION_TYPE = 'trading.restrict';
export const TRADING_RESTRICT_TARGET_SERVICE = 'svc-identity';
export const IDENTITY_UNFREEZE_ACTION_TYPE = 'identity.account_unfreeze';
export const IDENTITY_CLOSE_ACTION_TYPE = 'identity.account_close';
export const IDENTITY_REOPEN_ACTION_TYPE = 'identity.account_reopen';
export const IDENTITY_ARCHIVE_ACTION_TYPE = 'identity.account_archive';
export const IDENTITY_TIER_MOVE_ACTION_TYPE = 'identity.account_tier_move';
export const IDENTITY_LIMIT_CHANGE_ACTION_TYPE = 'identity.change_limit';
export const TRADE_OPS_OPERATOR_PERMISSION = 'admin:write';

const FOUNDER_ACTION_PREFIXES: readonly string[] = ['pay.', 'matching.', 'ledger.', 'bank.', 'token.', 'treasury.'];

const FOUNDER_ACTION_TYPES: readonly string[] = [
  'identity.change_fee_tier',
  IDENTITY_LIMIT_CHANGE_ACTION_TYPE,
  IDENTITY_TIER_MOVE_ACTION_TYPE,
  IDENTITY_ARCHIVE_ACTION_TYPE,
  'identity.auth_key_rotate',
  'identity.auth_key_remove_old',
  'identity.approval_policy.set',
];

const OPERATOR_TARGET_SERVICES: readonly string[] = ['svc-edge', 'svc-p2p', 'svc-identity'];

const norm = (v: string): string => v.trim().toLowerCase();
const verbOf = (targetId: string): string => {
  const n = norm(targetId);
  return n.includes(':') ? n.slice(0, n.indexOf(':')) : n;
};

function isFounderName(name: string): boolean {
  const n = norm(name);
  const head = verbOf(name);
  return [n, head].some((x) => FOUNDER_ACTION_TYPES.includes(x) || FOUNDER_ACTION_PREFIXES.some((p) => x.startsWith(p)));
}

/** What is applied decides who may approve it, not the name its requester gave it. */
function stopsAtTheEdge(subject: ApprovalSubject): boolean {
  return norm(subject.targetService) === 'svc-edge' && verbOf(subject.targetId) === 'kill';
}

export function inFounderNamespace(subject: ApprovalSubject): boolean {
  return isFounderName(subject.actionType) || isFounderName(subject.targetId);
}

export type ApprovalSubject = {
  readonly actionType: string;
  readonly targetService: string;
  readonly targetId: string;
  readonly kind?: 'four_eyes' | 'same_person' | undefined;
};

export function audienceOfApproval(subject: ApprovalSubject): ActionAudience {
  if (subject.kind === 'same_person') return 'self';
  const type = norm(subject.actionType);
  const service = norm(subject.targetService);
  const verb = verbOf(subject.targetId);
  if (FOUNDER_LEVEL_ACTION_TYPES.includes(type) || stopsAtTheEdge(subject)) return 'founder';
  if (type === TRADING_RESTRICT_ACTION_TYPE && service === TRADING_RESTRICT_TARGET_SERVICE) return 'trade_ops';
  if (PROTECTIVE_OPERATOR_APPROVALS.some((p) => p.actionType === type && p.targetService === service && p.targetVerb === verb))
    return 'operator';
  if (isFounderName(subject.actionType) || isFounderName(subject.targetId)) return 'founder';
  if (!OPERATOR_TARGET_SERVICES.includes(service)) return 'founder';
  return 'operator';
}

const MODULE_OPERATOR_SCOPES: readonly string[] = ['market:ops', 'support:ops'];

export function isOperatorPrincipal(
  principal: {
    readonly userId: string;
    readonly mfa: boolean;
    readonly scopes: readonly string[];
    readonly kid?: string | undefined;
    readonly sub_account?: string | undefined;
  },
  privilegedUserIds: readonly string[] = [],
): boolean {
  const actor = factorActor(principal, privilegedUserIds);
  if (actor.delegated) return false;
  return actor.privileged || principal.scopes.some((s) => MODULE_OPERATOR_SCOPES.includes(s));
}

/** Which desk decides on which kind of request. The first line that fits counts; anything else is for whoever may act for the house. */
const DECIDED_BY: readonly (readonly [prefix: string, scopes: readonly string[]])[] = [
  ['kyc.', ['admin:compliance']],
  ['edge.compliance', ['admin:compliance', 'admin:write']],
  ['affiliates.', ['admin:write']],
  ['waitlist.', ['admin:write']],
  ['', ['admin:write', 'admin:compliance', 'admin:treasury', 'support:ops']],
];

/** Who may be the second person: somebody who may take such a decision, and not whoever may only read customers or run a market. */
export function mayDecide(scopes: readonly string[], subject: ApprovalSubject): boolean {
  const names = [norm(subject.actionType), norm(subject.targetId)];
  const wanted = DECIDED_BY.find(([prefix]) => names.some((name) => name.startsWith(prefix)))?.[1] ?? [];
  return wanted.some((scope) => scopes.includes(scope));
}

export interface FounderDirectory {
  isFounder(userId: string): Promise<boolean>;
}

export function staticFounderDirectory(ids: readonly string[]): FounderDirectory {
  const set = new Set(ids.map((i) => i.toLowerCase()));
  return { isFounder: async (userId) => set.has(userId.toLowerCase()) };
}

export function isTradeOpsOperatorPrincipal(principal: {
  readonly mfa: boolean;
  readonly scopes: readonly string[];
  readonly kid?: string | undefined;
  readonly sub_account?: string | undefined;
}): boolean {
  return principal.mfa === true && !principal.kid && !principal.sub_account && principal.scopes.includes(TRADE_OPS_OPERATOR_PERMISSION);
}

export function isInteractiveFounderPrincipal(principal: {
  readonly mfa: boolean;
  readonly kid?: string | undefined;
  readonly sub_account?: string | undefined;
}): boolean {
  return principal.mfa === true && !principal.kid && !principal.sub_account;
}
