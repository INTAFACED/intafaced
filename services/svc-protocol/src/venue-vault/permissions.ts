export type VenueKeyPermissions = {
  readonly scopes: readonly string[];
  readonly flags?: Readonly<Record<string, boolean | string | number>>;
};

function normalisedName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
}

function nameMovesFunds(name: string): boolean {
  const folded = normalisedName(name);
  return (
    folded.includes('withdraw') ||
    folded.includes('transfer') ||
    folded.includes('send') ||
    folded.includes('fundout') ||
    folded.includes('fundsout') ||
    folded === 'wallet:readwrite'
  );
}

export class WithdrawalPermissionRefusedError extends Error {
  readonly code = 'venue_vault.withdrawal_permission_refused' as const;
  constructor(detail: string) {
    super(`venue vault refused a key with withdrawal permission (${detail})`);
    this.name = 'WithdrawalPermissionRefusedError';
  }
}

export function withdrawalPermissionHits(permissions: VenueKeyPermissions): string[] {
  if (
    !permissions ||
    !Array.isArray(permissions.scopes) ||
    permissions.scopes.length === 0 ||
    permissions.scopes.some((scope) => typeof scope !== 'string' || normalisedName(scope) === '')
  ) {
    throw new WithdrawalPermissionRefusedError('scopes');
  }
  const rawFlags: unknown = permissions.flags;
  if (rawFlags !== undefined) {
    const plain =
      typeof rawFlags === 'object' && rawFlags !== null && !Array.isArray(rawFlags) && Object.getPrototypeOf(rawFlags) === Object.prototype;
    const primitives =
      plain && Object.values(rawFlags as Record<string, unknown>).every((v) => ['boolean', 'string', 'number'].includes(typeof v));
    if (!plain || !primitives) throw new WithdrawalPermissionRefusedError('flags');
  }
  const hits: string[] = [];
  for (const scope of permissions.scopes) {
    if (nameMovesFunds(scope)) hits.push(`scope:${scope}`);
  }
  for (const [key, value] of Object.entries(permissions.flags ?? {})) {
    const disabled = value === false || value === 0 || (typeof value === 'string' && ['false', '0'].includes(value.toLowerCase()));
    if (!disabled && nameMovesFunds(key)) hits.push(`flag:${key}`);
    if (typeof value === 'string' && nameMovesFunds(value)) hits.push(`flag:${key}=${value}`);
  }
  return hits;
}

export function assertTradeOnly(permissions: VenueKeyPermissions): void {
  const hits = withdrawalPermissionHits(permissions);
  if (hits.length > 0) throw new WithdrawalPermissionRefusedError(hits.join(','));
}
