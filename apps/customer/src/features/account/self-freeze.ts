export const FREEZE_REASONS = ['compromise', 'temporary', 'personal'] as const;
export type FreezeReason = (typeof FREEZE_REASONS)[number];

export const LIFT_REFUSAL_KEYS: Readonly<Record<string, string>> = {
  'identity.self_freeze_lift_wait_unset': 'liftWaitUnset',
  'identity.second_factor_required': 'liftNeedsFactor',
  'identity.self_freeze_lift_not_asked': 'liftNotAsked',
  'identity.self_freeze_lift_new_password': 'liftNewPassword',
};

export function liftWaitWords(seconds: number): {
  key: 'liftTooSoonOneSecond' | 'liftTooSoonSeconds' | 'liftTooSoonMinutes' | 'liftTooSoonHours';
  n: number;
} {
  if (seconds <= 1) return { key: 'liftTooSoonOneSecond', n: 1 };
  if (seconds < 120) return { key: 'liftTooSoonSeconds', n: seconds };
  if (seconds < 7200) return { key: 'liftTooSoonMinutes', n: Math.ceil(seconds / 60) };
  return { key: 'liftTooSoonHours', n: Math.ceil(seconds / 3600) };
}

export function liftRequestId(userId: string, since: string): string {
  return `self-freeze-lift:${userId}:${since}`;
}

export const REASON_KEYS: Readonly<Record<FreezeReason, string>> = {
  compromise: 'reasonCompromise',
  temporary: 'reasonTemporary',
  personal: 'reasonPersonal',
};

export const FREEZE_REFUSAL_KEYS: Readonly<Record<string, string>> = {
  'auth.invalid_credentials': 'refusedPassword',
  'auth.mfa_required': 'refusedDelegated',
  'auth.account_frozen': 'refusedClosed',
};
