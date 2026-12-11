/**
 * Drop all other private streams when a recovery code revokes the other sessions.
 * The recovered session's stream stays. Refuse if the code is spent or missing.
 * Not a redo of revoke-all-keys.
 */
export class RecoveryCodeStreamError extends Error {
  constructor(
    message: string,
    readonly code: 'auth.recovery_missing' | 'auth.recovery_spent',
  ) {
    super(message);
    this.name = 'RecoveryCodeStreamError';
  }
}
