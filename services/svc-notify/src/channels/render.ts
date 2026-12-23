import { coinName } from '@intafaced/contracts/coin-name';
import { DEFAULT_LOCALE, createTranslator, hasCatalog, isMessageKey, type ParamValue } from '@intafaced/i18n';
import type { Notification } from '../store.js';

export interface RenderedCopy {
  readonly title: string;
  readonly body: string;
  readonly footer: string | null;
}

/** The values of a message with each coin under the name people know. The app writes some messages itself from these. */
export function namedParams(params: Notification['params']): Notification['params'] {
  return Object.fromEntries(Object.entries(params).map(([key, value]) => [key, typeof value === 'string' ? coinName(value) : value]));
}

function toParamValues(params: Notification['params']): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {};
  for (const [key, value] of Object.entries(namedParams(params))) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint') {
      out[key] = value;
    } else if (value === null || value === undefined) {
      out[key] = '—';
    } else {
      out[key] = JSON.stringify(value);
    }
  }
  return out;
}

export function normaliseLocale(locale: string | null | undefined): string {
  return locale && hasCatalog(locale) ? locale : DEFAULT_LOCALE;
}

export function renderNotification(notification: Notification, locale: string): RenderedCopy {
  const t = createTranslator(normaliseLocale(locale), undefined, { mode: 'prod' });
  const params = toParamValues(notification.params);
  const bodyCore = t.tUnsafe(notification.bodyKey, params);
  const footer = t.t('notify.channel.footer');
  return {
    title: t.tUnsafe(notification.titleKey, params),
    body: footer ? `${bodyCore}\n\n${footer}` : bodyCore,
    footer: footer || null,
  };
}

export function renderInboxCopy(notification: Notification, locale: string): { title: string; body: string } {
  const t = createTranslator(normaliseLocale(locale), undefined, { mode: 'prod' });
  const params = toParamValues(notification.params);
  const title = resolveInboxString(t, notification.titleKey, params);
  let body = resolveInboxString(t, notification.bodyKey, params);
  if (notification.params.code === 'notify.email_provider_unset') {
    const extra = resolveInboxString(t, 'notify.merchant.email_provider_unset.body', params);
    body = `${body}\n${extra}`;
  }
  return { title, body };
}

function resolveInboxString(t: ReturnType<typeof createTranslator>, key: string, params: Record<string, ParamValue>): string {
  if (!isMessageKey(key)) return key;
  return t.tUnsafe(key, params);
}

export function renderVerification(locale: string, code: string, ttlMinutes: number): RenderedCopy {
  const t = createTranslator(normaliseLocale(locale), undefined, { mode: 'prod' });
  return {
    title: t.t('notify.channel.verify.title'),
    body: t.t('notify.channel.verify.body', { code, minutes: ttlMinutes }),
    footer: null,
  };
}
