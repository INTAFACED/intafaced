import {
  ONBOARDING_ITEMS,
  TOKEN_BLOCKED,
  type HumanTokenTier,
  type ProtocolBlockedToken,
  type ProtocolBlocklistRefusal,
  type ProtocolPermissionedToken,
  type OnboardingItem,
  type ProtocolNameTagRefusal,
  type ProtocolNameTagRequest,
  type ProtocolOnboardingChecklist,
  type ProtocolOnboardingOpenInput,
  type ProtocolOnboardingRefusal,
  type ProtocolTierAudit,
  type ProtocolTierRefusal,
  type ProtocolTokenTier,
} from '@intafaced/contracts/protocol-address-risk';

export class TrustDeskRefusedError extends Error {
  constructor(
    readonly code: ProtocolTierRefusal | ProtocolOnboardingRefusal | ProtocolNameTagRefusal | ProtocolBlocklistRefusal,
    message: string,
  ) {
    super(message);
    this.name = 'TrustDeskRefusedError';
  }
}

export type TierAskOutcome = { kind: 'asked'; tier: ProtocolTokenTier } | { kind: 'pending' };
export type TierApproveOutcome = { kind: 'approved'; tier: ProtocolTokenTier } | { kind: 'unknown' } | { kind: 'same_approver' };
export type TierRemoveOutcome = { kind: 'removed'; tier: ProtocolTokenTier } | { kind: 'none_set' };
export type OnboardingApproveOutcome =
  | { kind: 'approved'; checklist: ProtocolOnboardingChecklist }
  | { kind: 'unknown' }
  | { kind: 'same_approver' }
  | { kind: 'incomplete'; missing: OnboardingItem[] };
export type NameTagApproveOutcome =
  { kind: 'approved'; request: ProtocolNameTagRequest } | { kind: 'unknown' } | { kind: 'same_approver' } | { kind: 'no_proof' };

export interface TrustDeskStore {
  tiers(chainId: number, auditLimit: number): Promise<{ tiers: ProtocolTokenTier[]; audit: ProtocolTierAudit[] }>;
  askTier(input: { chainId: number; token: string; tier: HumanTokenTier; reason: string; requesterId: string }): Promise<TierAskOutcome>;
  approveTier(input: { chainId: number; requestId: string; approverId: string }): Promise<TierApproveOutcome>;
  removeTier(input: { chainId: number; token: string; reason: string; actorId: string }): Promise<TierRemoveOutcome>;
  checklists(chainId: number): Promise<ProtocolOnboardingChecklist[]>;
  openChecklist(
    input: ProtocolOnboardingOpenInput & { chainId: number; openedBy: string },
  ): Promise<{ kind: 'opened'; checklist: ProtocolOnboardingChecklist } | { kind: 'duplicate' }>;
  approveChecklist(input: { chainId: number; checklistId: string; approverId: string; reason: string }): Promise<OnboardingApproveOutcome>;
  nameTags(chainId: number): Promise<ProtocolNameTagRequest[]>;
  requestNameTag(input: {
    chainId: number;
    address: string;
    tag: string;
    reason: string;
    requesterId: string;
  }): Promise<{ kind: 'requested'; request: ProtocolNameTagRequest } | { kind: 'pending' }>;
  approveNameTag(input: { chainId: number; requestId: string; approverId: string }): Promise<NameTagApproveOutcome>;
  blocklist(chainId: number): Promise<{ blocked: ProtocolBlockedToken[]; permissioned: ProtocolPermissionedToken[] }>;
  addToBlocklist(input: {
    chainId: number;
    token: string;
    reason: string;
    actorId: string;
  }): Promise<{ kind: 'added'; entry: ProtocolBlockedToken } | { kind: 'already_blocked' }>;
  blockedAmong(chainId: number, tokens: readonly string[]): Promise<string[]>;
}

const AUDIT_LIMIT = 200;

export function missingItems(c: Pick<ProtocolOnboardingChecklist, OnboardingItem>): OnboardingItem[] {
  return ONBOARDING_ITEMS.filter((item) => c[item] === null || c[item] === '');
}

const ITEM_WORDS: Readonly<Record<OnboardingItem, string>> = {
  legalEntity: 'legal entity',
  tokenContract: 'token contract',
  checkerAddress: 'checker address',
  wrapperAddress: 'wrapper address',
  routingRegistration: 'routing registration',
};
const missingWords = (missing: readonly OnboardingItem[]): string => missing.map((m) => ITEM_WORDS[m]).join(', ');

export async function readTiers(store: TrustDeskStore, chainId: number, now: Date) {
  return { asOf: now.toISOString(), chainId, ...(await store.tiers(chainId, AUDIT_LIMIT)) };
}

export async function askTier(
  store: TrustDeskStore,
  input: { chainId: number; token: string; tier: HumanTokenTier; reason: string; requesterId: string },
): Promise<ProtocolTokenTier> {
  const outcome = await store.askTier({ ...input, token: input.token.toLowerCase(), reason: input.reason.trim() });
  if (outcome.kind === 'pending')
    throw new TrustDeskRefusedError(
      'protocol.tiers.request_pending',
      'A tier change for this token is already waiting for a second approver.',
    );
  return outcome.tier;
}

export async function approveTier(store: TrustDeskStore, input: { chainId: number; requestId: string; approverId: string }) {
  const outcome = await store.approveTier(input);
  if (outcome.kind === 'unknown')
    throw new TrustDeskRefusedError('protocol.tiers.request_unknown', 'That tier change is not waiting for approval on this network.');
  if (outcome.kind === 'same_approver')
    throw new TrustDeskRefusedError(
      'protocol.tiers.same_approver',
      'You asked for this tier, so a different person must approve it. Nothing was changed.',
    );
  return outcome.tier;
}

export async function removeTier(store: TrustDeskStore, input: { chainId: number; token: string; reason: string; actorId: string }) {
  const outcome = await store.removeTier({ ...input, token: input.token.toLowerCase(), reason: input.reason.trim() });
  if (outcome.kind === 'none_set') throw new TrustDeskRefusedError('protocol.tiers.none_set', 'This token has no human tier to remove.');
  return outcome.tier;
}

export async function readChecklists(store: TrustDeskStore, chainId: number, now: Date) {
  return { asOf: now.toISOString(), chainId, checklists: await store.checklists(chainId) };
}

const blankToNull = (v: string | null): string | null => (v === null || v.trim() === '' ? null : v.trim());

export async function openChecklist(store: TrustDeskStore, input: ProtocolOnboardingOpenInput & { chainId: number; openedBy: string }) {
  const outcome = await store.openChecklist({
    ...input,
    pool: input.pool.trim(),
    legalEntity: blankToNull(input.legalEntity),
    routingRegistration: blankToNull(input.routingRegistration),
    tokenContract: input.tokenContract?.toLowerCase() ?? null,
    checkerAddress: input.checkerAddress?.toLowerCase() ?? null,
    wrapperAddress: input.wrapperAddress?.toLowerCase() ?? null,
  });
  if (outcome.kind === 'duplicate')
    throw new TrustDeskRefusedError('protocol.onboarding.duplicate', 'A checklist for this pool is already on this network.');
  return outcome.checklist;
}

export async function approveChecklist(
  store: TrustDeskStore,
  input: { chainId: number; checklistId: string; approverId: string; reason: string },
) {
  const outcome = await store.approveChecklist({ ...input, reason: input.reason.trim() });
  if (outcome.kind === 'unknown')
    throw new TrustDeskRefusedError('protocol.onboarding.unknown', 'That checklist is not open on this network.');
  if (outcome.kind === 'same_approver')
    throw new TrustDeskRefusedError(
      'protocol.onboarding.same_approver',
      'You opened this checklist, so a different person must approve it. Nothing was approved.',
    );
  if (outcome.kind === 'incomplete')
    throw new TrustDeskRefusedError(
      'protocol.onboarding.incomplete',
      `This checklist cannot be approved while it is missing: ${missingWords(outcome.missing)}. Nothing was approved.`,
    );
  return outcome.checklist;
}

export async function readNameTags(store: TrustDeskStore, chainId: number, now: Date) {
  return { asOf: now.toISOString(), chainId, requests: await store.nameTags(chainId) };
}

export async function requestNameTag(
  store: TrustDeskStore,
  input: { chainId: number; address: string; tag: string; reason: string; requesterId: string },
): Promise<ProtocolNameTagRequest> {
  const outcome = await store.requestNameTag({
    ...input,
    address: input.address.toLowerCase(),
    tag: input.tag.trim(),
    reason: input.reason.trim(),
  });
  if (outcome.kind === 'pending')
    throw new TrustDeskRefusedError('protocol.nametags.request_pending', 'A name tag for this address is already waiting for approval.');
  return outcome.request;
}

export async function approveNameTag(store: TrustDeskStore, input: { chainId: number; requestId: string; approverId: string }) {
  const outcome = await store.approveNameTag(input);
  if (outcome.kind === 'unknown')
    throw new TrustDeskRefusedError('protocol.nametags.request_unknown', 'That name tag is not waiting for approval on this network.');
  if (outcome.kind === 'no_proof')
    throw new TrustDeskRefusedError(
      'protocol.nametags.no_proof',
      'No proof of ownership is stored for this address, so its name tag cannot be approved. Nothing was approved.',
    );
  if (outcome.kind === 'same_approver')
    throw new TrustDeskRefusedError(
      'protocol.nametags.same_approver',
      'You already approved this name tag, so a different person must give the second approval. Nothing was changed.',
    );
  return outcome.request;
}

export async function readBlocklist(store: TrustDeskStore, chainId: number, now: Date) {
  return { asOf: now.toISOString(), chainId, ...(await store.blocklist(chainId)) };
}

export async function addToBlocklist(store: TrustDeskStore, input: { chainId: number; token: string; reason: string; actorId: string }) {
  const outcome = await store.addToBlocklist({ ...input, token: input.token.toLowerCase(), reason: input.reason.trim() });
  if (outcome.kind === 'already_blocked')
    throw new TrustDeskRefusedError('protocol.blocklist.already_blocked', 'This token is already on the blocklist.');
  return outcome.entry;
}

export class TokenBlockedError extends Error {
  readonly code = TOKEN_BLOCKED;
  constructor(readonly tokens: readonly string[]) {
    super(`${TOKEN_BLOCKED}: ${tokens.join(', ')} ${tokens.length === 1 ? 'is' : 'are'} on the blocklist, so it is not routed.`);
    this.name = 'TokenBlockedError';
  }
}

export async function requireRoutable(
  store: Pick<TrustDeskStore, 'blockedAmong'>,
  chainId: number,
  tokens: readonly string[],
): Promise<void> {
  const blocked = await store.blockedAmong(chainId, [...new Set(tokens.map((t) => t.toLowerCase()))]);
  if (blocked.length > 0) throw new TokenBlockedError(blocked);
}
