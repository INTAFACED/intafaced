import { useState, type FormEvent } from 'react';
import type { MfaResetView } from '@intafaced/contracts/identity';
import { useMounted } from '../../shared/outside';
import type { ApiResult } from '../../shared/api';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;

const WORDED = [
  'identity.mfa_reset_unconfigured',
  'identity.mfa_reset_no_proved_address',
  'identity.mfa_reset_not_enrolled',
  'identity.security_locked',
  'auth.invalid_credentials',
  'auth.code_invalid',
  'auth.code_expired',
  'auth.too_many_attempts',
  'auth.codes_unwired',
  'vendor.email',
] as const;
type Worded = (typeof WORDED)[number];
export const worded = (code: string | undefined): code is Worded => (WORDED as readonly string[]).includes(code ?? '');
export const TO_SUPPORT = new Set<string>([
  'identity.mfa_reset_unconfigured',
  'identity.mfa_reset_no_proved_address',
  'identity.security_locked',
  'auth.codes_unwired',
  'vendor.email',
]);

export function formValue(form: HTMLFormElement, name: string): string {
  const field = form.elements.namedItem(name);
  return field instanceof HTMLInputElement ? field.value.trim() : '';
}

export function useMfaReset() {
  const [view, setView] = useState<MfaResetView | null>(null);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const mounted = useMounted();

  async function run(ask: () => Promise<ApiResult<MfaResetView>>) {
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    const answer = await ask();
    if (!mounted.current) return;
    setBusy(false);
    if (answer.ok) setView(answer.data);
    else setRefusal(answer);
  }
  async function send(event: FormEvent<HTMLFormElement>, read: (form: HTMLFormElement) => () => Promise<ApiResult<MfaResetView>>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const ask = read(form);
    form.querySelectorAll<HTMLInputElement>('input[type=password], input[name=mfaResetCode]').forEach((field) => (field.value = ''));
    await run(ask);
  }
  function again() {
    setRefusal(null);
    setView(null);
  }
  return { view, busy, refusal, run, send, again };
}
