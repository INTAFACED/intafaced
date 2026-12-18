import type { RecipeName } from '../index.js';
import { grantFor, modulesFor } from './caller-allowlist.js';
import { recipeCandidates } from './recipe-gate.js';

export const CALLER_UNBOUND = 'ledger.caller_unbound';
export const CALLER_FORBIDDEN = 'ledger.caller_forbidden';

export type PostCaller =
  { readonly kind: 'bound'; readonly service: string } | { readonly kind: 'legacy'; readonly claimed: string | null };

export interface BindingViolation {
  readonly code: typeof CALLER_UNBOUND | typeof CALLER_FORBIDDEN;
  readonly reason: 'unbound' | 'recipe' | 'module';
  readonly service: string | null;
  readonly module: string;
  readonly recipe: string | null;
}

export interface CallerBindingOptions {
  readonly onViolation?: (violation: BindingViolation) => void;
  readonly keysConfigured?: boolean;
}

export const KEY_REQUIRED_RECIPES: ReadonlySet<RecipeName> = new Set<RecipeName>([
  'buybackOrderHold',
  'buybackOrderHoldRelease',
  'buybackTakerFill',
]);

export type WirePost = {
  module: string;
  reason: string;
  entries: readonly {
    account: { ownerType: string; kind: string; ownerId?: string; purpose?: string };
    direction: string;
  }[];
};

function fail(
  code: BindingViolation['code'],
  reason: BindingViolation['reason'],
  service: string | null,
  module: string,
  recipe: string | null,
): { ok: false; violation: BindingViolation } {
  return { ok: false, violation: { code, reason, service, module, recipe } };
}

export function judgeCallerPost(
  caller: PostCaller,
  body: WirePost,
): { ok: true; recipe: RecipeName | null } | { ok: false; violation: BindingViolation } {
  const service = caller.kind === 'bound' ? caller.service : caller.claimed;
  if (!service) return fail(CALLER_UNBOUND, 'unbound', null, body.module, null);

  const candidates = recipeCandidates(body);
  if (candidates.length === 0) {
    if (!modulesFor(service).has(body.module)) {
      return fail(CALLER_FORBIDDEN, 'module', service, body.module, null);
    }
    return { ok: true, recipe: null };
  }

  let firstForbidden: { ok: false; violation: BindingViolation } | undefined;
  for (const recipe of candidates) {
    const grant = grantFor(service, recipe);
    if (!grant) {
      firstForbidden ??= fail(CALLER_FORBIDDEN, 'recipe', service, body.module, recipe);
      continue;
    }
    if (body.module !== grant.module) {
      firstForbidden ??= fail(CALLER_FORBIDDEN, 'module', service, body.module, recipe);
      continue;
    }
    return { ok: true, recipe };
  }
  return firstForbidden ?? fail(CALLER_FORBIDDEN, 'recipe', service, body.module, candidates[0] ?? null);
}
