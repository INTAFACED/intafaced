import { PASSKEY_PURPOSES } from '@intafaced/contracts/identity-list-passkeys-procedures';
export type PasskeyPurpose = (typeof PASSKEY_PURPOSES)[number];

export function purposesOf(credential: { purposes?: unknown }): PasskeyPurpose[] {
  const raw = Array.isArray(credential.purposes) ? credential.purposes : [];
  return PASSKEY_PURPOSES.filter((purpose) => raw.includes(purpose));
}

export function parsePurposes(field: string): PasskeyPurpose[] | null {
  if (field === '') return [];
  const parts = field.split(',');
  const known = parts.filter((part): part is PasskeyPurpose => (PASSKEY_PURPOSES as readonly string[]).includes(part));
  if (known.length !== parts.length || new Set(known).size !== known.length) return null;
  return encodePurposes(known) === field ? PASSKEY_PURPOSES.filter((purpose) => known.includes(purpose)) : null;
}

export function encodePurposes(purposes: readonly PasskeyPurpose[]): string {
  return [...new Set(purposes)].sort().join(',');
}

export function credentialsFor<T extends { purposes?: unknown }>(credentials: readonly T[], purpose: PasskeyPurpose): T[] {
  const bound = credentials.filter((credential) => purposesOf(credential).includes(purpose));
  if (bound.length > 0) return bound;
  const free = credentials.filter((credential) => purposesOf(credential).length === 0);
  return free.length > 0 ? free : [...credentials];
}

export function stepUpPurposeOf(scope: string): PasskeyPurpose {
  return scope.startsWith('identity.step_up.') ? 'security_change' : 'money_out';
}
