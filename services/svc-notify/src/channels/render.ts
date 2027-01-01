import type { ChannelId } from '@intafaced/contracts/notify-call-schemas';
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

/** A warning on a device is what the screen says and nothing else: the line about a confirmed address belongs to a message sent to one. */
export function renderNotification(notification: Notification, locale: string, channel: ChannelId): RenderedCopy {
  const t = createTranslator(normaliseLocale(locale), undefined, { mode: 'prod' });
  const params = toParamValues(notification.params);
  const bodyCore = t.tUnsafe(notification.bodyKey, params);
  const footer = channel === 'push' ? null : t.t('notify.channel.footer');
  return {
    title: t.tUnsafe(notification.titleKey, params),
    body: footer ? `${bodyCore}\n\n${footer}` : bodyCore,
    footer: footer || null,
  };
}

/** What somebody has, moved or could lose. A price is no secret: everybody sees the same one. */
const AMOUNTS: ReadonlySet<string> = new Set(
  'qty ofTotal amount result fee stillOpen cost left was used value margin asked contracts notional'.split(' '),
);
/** Their own words can hold a size, so they lose every number. */
const OWN_WORDS: ReadonlySet<string> = new Set(['sentence', 'message']);
const HIDDEN = '••••';

/** The message without amounts, or null when it has none. */
export function renderQuiet(notification: Notification, locale: string): { title: string; body: string } | null {
  const params = Object.fromEntries(
    Object.entries(notification.params).map(([key, value]) => {
      if (value === null || value === '') return [key, value];
      if (AMOUNTS.has(key) || (key === 'level' && notification.kind === 'trade.risk.margin')) return [key, HIDDEN];
      return [key, OWN_WORDS.has(key) && typeof value === 'string' ? value.replace(/\d[\d.,]*/g, HIDDEN) : value];
    }),
  );
  const full = renderNotification(notification, locale, 'push');
  const { title, body } = renderNotification({ ...notification, params }, locale, 'push');
  return full.title === title && full.body === body ? null : { title, body };
}

export function renderInboxCopy(notification: Notification, locale: string): { title: string; body: string } {
  const t = createTranslator(normaliseLocale(locale), undefined, { mode: 'prod' });
  const params = toParamValues(notification.params);
  const title = resolveInboxString(t, notification.titleKey, params);
  const body = resolveInboxString(t, notification.bodyKey, params);
  return { title, body };
}

function resolveInboxString(t: ReturnType<typeof createTranslator>, key: string, params: Record<string, ParamValue>): string {
  if (!isMessageKey(key)) return key;
  return t.tUnsafe(key, params);
}

/** On a phone it is the first message somebody gets from us, right after they said yes, so it shows them how every later one comes. The app reads the code itself. */
export function renderVerification(
  locale: string,
  { code, minutes, push = false }: { code: string; minutes: number; push?: boolean },
): RenderedCopy {
  const t = createTranslator(normaliseLocale(locale), undefined, { mode: 'prod' });
  if (push) return { title: t.t('notify.channel.verify.push.title'), body: t.t('notify.channel.verify.push.body', { code }), footer: null };
  return {
    title: t.t('notify.channel.verify.title'),
    body: t.t('notify.channel.verify.body', { code, minutes }),
    footer: null,
  };
}
