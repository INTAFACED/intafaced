export const OUT_OF_RANGE = 'identity.session_setting_out_of_range';

export function minutesFrom(raw: string): number | null {
  const value = raw.trim();
  return /^[1-9]\d{0,6}$/.test(value) ? Number(value) : null;
}

export function spoken(seconds: number): { unit: 'days' | 'hours' | 'minutes' | 'seconds'; count: number } {
  if (seconds % 86_400 === 0) return { unit: 'days', count: seconds / 86_400 };
  if (seconds % 3_600 === 0) return { unit: 'hours', count: seconds / 3_600 };
  if (seconds % 60 === 0) return { unit: 'minutes', count: seconds / 60 };
  return { unit: 'seconds', count: seconds };
}
