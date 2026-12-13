export type UserStatus = 'active' | 'frozen' | 'closed';

export class UserStatusError extends Error {
  constructor(
    message: string,
    readonly code: 'auth.account_frozen',
  ) {
    super(message);
    this.name = 'UserStatusError';
  }
}

function optionalUserStatus(value: unknown): UserStatus | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value !== 'string') return undefined;
  const status = value.trim();
  if (status === 'active' || status === 'frozen' || status === 'closed') return status;
  return undefined;
}

function userIsActive(status: string | null | undefined): boolean {
  return optionalUserStatus(status) === 'active';
}

export function assertUserActive(status: string | null | undefined): void {
  if (userIsActive(status)) return;
  const named = optionalUserStatus(status);
  throw new UserStatusError(`Account is ${named ?? 'frozen'}`, 'auth.account_frozen');
}
