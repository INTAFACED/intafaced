import { FLAG_REGISTRY, enforcementOf, type FlagDef, type FlagEnforcement } from './flags.js';

export const FREEZE_AUTHORITY_FLAG_KEY = 'ledger.posting' as const;

export type FreezeAuthorityCheck =
  | {
      readonly ok: true;
      readonly key: typeof FREEZE_AUTHORITY_FLAG_KEY;
      readonly enforcement: Extract<FlagEnforcement, { kind: 'operator-api' }>;
    }
  | {
      readonly ok: false;
      readonly key: string;
      readonly code: 'refuse.not_freeze_authority' | 'refuse.wrong_enforcement' | 'refuse.unknown_flag';
      readonly reason: string;
    };

export function listFreezeAuthorities(): readonly FlagDef[] {
  return FLAG_REGISTRY.filter((f) => {
    if (f.key !== FREEZE_AUTHORITY_FLAG_KEY) return false;
    return f.enforcement.kind === 'operator-api';
  });
}

export function assertFreezeAuthority(key: string): FreezeAuthorityCheck {
  const trimmed = key.trim();
  if (trimmed === '') {
    return {
      ok: false,
      key,
      code: 'refuse.unknown_flag',
      reason: 'freeze authority: empty key — cannot invent a freeze path.',
    };
  }

  const enforcement = enforcementOf(trimmed);
  const known = FLAG_REGISTRY.some((f) => f.key === trimmed);

  if (!known) {
    return {
      ok: false,
      key: trimmed,
      code: 'refuse.unknown_flag',
      reason: `freeze authority: "${trimmed}" is not in FLAG_REGISTRY — refuse invent freeze outside the map.`,
    };
  }

  if (trimmed !== FREEZE_AUTHORITY_FLAG_KEY) {
    return {
      ok: false,
      key: trimmed,
      code: 'refuse.not_freeze_authority',
      reason:
        `freeze authority: "${trimmed}" is not the ledger freeze path. ` +
        `Only "${FREEZE_AUTHORITY_FLAG_KEY}" freezes value movement platform-wide. ` +
        `Module kill-switches and service-env gates are not freezes of the book.`,
    };
  }

  if (enforcement.kind !== 'operator-api') {
    return {
      ok: false,
      key: trimmed,
      code: 'refuse.wrong_enforcement',
      reason: `freeze authority: "${trimmed}" must be operator-api (live freeze surface). ` + `Got kind=${enforcement.kind}.`,
    };
  }

  return {
    ok: true,
    key: FREEZE_AUTHORITY_FLAG_KEY,
    enforcement,
  };
}

export function inventFreezeOutsideLedger(label: string): FreezeAuthorityCheck {
  const asKey = label.trim();
  return assertFreezeAuthority(asKey);
}

export function freezeAuthorityNote(): string {
  const check = assertFreezeAuthority(FREEZE_AUTHORITY_FLAG_KEY);
  if (!check.ok) {
    return 'freeze authority: MISCONFIGURED — ledger.posting is not a live operator freeze. Fix FLAG_REGISTRY.';
  }
  const e = check.enforcement;
  return (
    `freeze authority: ${FREEZE_AUTHORITY_FLAG_KEY} via ${e.envVar} on ${e.service}, ` +
    `live surface ${e.surface}. No other flag freezes the book.`
  );
}
