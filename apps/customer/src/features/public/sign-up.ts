import type { ApiResult } from '../../shared/api';

const NOT_COUNTRIES = new Set(['EU', 'EZ', 'UN', 'QO', 'XA', 'XB', 'ZZ']);

function isCurrentRegion(code: string): boolean {
  try {
    return Intl.getCanonicalLocales(`und-${code}`)[0] === `und-${code}`;
  } catch {
    return false;
  }
}

export function countryOptions(locale: string): Array<{ code: string; name: string }> {
  let names: Intl.DisplayNames;
  try {
    names = new Intl.DisplayNames([locale, 'en'], { type: 'region', fallback: 'code' });
  } catch {
    names = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'code' });
  }
  const out: Array<{ code: string; name: string }> = [];
  const seen = new Set<string>();
  for (let a = 65; a <= 90; a++) {
    for (let b = 65; b <= 90; b++) {
      const code = String.fromCharCode(a, b);
      if (NOT_COUNTRIES.has(code) || !isCurrentRegion(code)) continue;
      const name = names.of(code);
      if (!name || name === code || seen.has(name)) continue;
      seen.add(name);
      out.push({ code, name });
    }
  }
  return out.sort((x, y) => x.name.localeCompare(y.name, locale));
}

export function todayIso(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

const SIGN_UP_CODES = [
  'identity.registration_closed',
  'identity.registration_open_unset',
  'identity.signup_unwired',
  'identity.age_rule_unset',
  'identity.date_of_birth_invalid',
  'identity.underage',
  'identity.country_invalid',
  'identity.region_blocked',
  'identity.subdivision_required',
  'identity.us_person_blocked',
  'identity.us_person_unanswered',
  'identity.screening_unset',
  'identity.signup_expired',
  'identity.signup_code_used',
  'auth.too_many_attempts',
  'auth.password_policy',
  'auth.password_breached',
  'auth.handle_taken',
  'auth.email_taken',
] as const;
export type SignUpCode = (typeof SIGN_UP_CODES)[number];

export function signUpCode(result: Extract<ApiResult<unknown>, { ok: false }>): SignUpCode | undefined {
  return (SIGN_UP_CODES as readonly string[]).includes(result.code ?? '') ? (result.code as SignUpCode) : undefined;
}

export function secondsLeft(until: number, now = Date.now()): number {
  return Math.max(0, Math.ceil((until - now) / 1000));
}
