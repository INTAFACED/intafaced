import type { ApiResult } from '../../../../shared/api';
import { formatDay } from '../ui/format';
import type { mc } from './copy';

export function isStatementBusy(result: Extract<ApiResult<unknown>, { ok: false }>): boolean {
  const code = result.code?.startsWith('pay.') ? result.code : (/^(pay\.[a-z0-9_]+)/.exec(result.message)?.[1] ?? result.code ?? '');
  return code === 'pay.statement_busy';
}

export function payoutName(
  t: ReturnType<typeof mc.useCopy>['t'],
  locale: string,
  row: { createdAt?: string | null },
  approval?: { destinationMasked?: string } | null,
): string {
  const to = approval?.destinationMasked;
  if (!row.createdAt) return to ? t('payoutNameToBare', { to }) : t('payoutNameBare');
  const when = shortDay(row.createdAt, locale);
  return to ? t('payoutNameTo', { to, when }) : t('payoutNamePlain', { when });
}

export function shortDay(value: string, locale: string): string {
  return formatDay(value, locale) ?? value;
}

export function whoIs(id: string, me: string | null, names: ReadonlyMap<string, string>, you: string): string {
  if (id === me) return you;
  return names.get(id) ?? `${id.slice(0, 8)}…`;
}

export function localRefusal(message: string): Extract<ApiResult<never>, { ok: false }> {
  return { ok: false, reason: 'error', code: 'portal.local', message };
}
