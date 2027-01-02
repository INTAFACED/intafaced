import type { ChannelId } from '@intafaced/contracts/notify-call-schemas';
import { coinName } from '@intafaced/contracts/coin-name';
import { DEFAULT_LOCALE, createTranslator, formatNumber, hasCatalog, isMessageKey, type ParamValue } from '@intafaced/i18n';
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

const DIGITS = /^\d+(?:\.\d+)?$/;
/** The figures that come out of a division have up to 18 decimals. The row keeps them all, and a person reads these. */
function shownFigures({ kind, params }: Pick<Notification, 'kind' | 'params'>, locale: string): Record<string, string> {
  const { price, priceStep, ratio, asked } = params;
  const out: Record<string, string> = {};
  const fits = (value: unknown): value is string => typeof value === 'string' && DIGITS.test(value);
  // The price the app shows in that market.
  if (fits(price) && fits(priceStep)) {
    const places = priceStep.split('.')[1]?.length ?? 0;
    out['price'] = formatNumber(price, locale, { minFractionDigits: places, maxFractionDigits: places });
  }
  // What an alert or a waiting order names, every digit of it, written as `conditionWords` writes the level beside it.
  // The row keeps it plain: a ring that was cut off goes on from that price.
  if (kind.startsWith('alert.') || kind.startsWith('trade.wait.'))
    for (const key of ['markPrice', 'targetPrice']) {
      const value = params[key];
      if (fits(value)) out[key] = formatNumber(value, DEFAULT_LOCALE);
    }
  if (!kind.startsWith('trade.risk.')) return out;
  if (fits(ratio)) out['ratio'] = formatNumber(ratio, locale, { maxFractionDigits: 2, rounding: 'floor' });
  // Rounded up, as the floor of its negative: who adds what this says has added enough.
  if (fits(asked)) out['asked'] = formatNumber(`-${asked}`, locale, { maxFractionDigits: 2, rounding: 'floor', signDisplay: 'never' });
  return out;
}

function toParamValues(notification: Pick<Notification, 'kind' | 'params'>, locale: string): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {};
  for (const [key, value] of Object.entries({ ...namedParams(notification.params), ...shownFigures(notification, locale) })) {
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

/** Anybody can read a locked screen, so some messages have words of their own for it, without an address or a name. */
export const phoneWords = (key: string): string => {
  const phone = key.replace(/\.(title|body)$/, '.phone.$1');
  return isMessageKey(phone) ? phone : key;
};

/** A warning on a device is what the screen says and nothing else: the line about a confirmed address belongs to a message sent to one. */
export function renderNotification(notification: Notification, locale: string, channel: ChannelId): RenderedCopy {
  const t = createTranslator(normaliseLocale(locale), undefined, { mode: 'prod' });
  const params = toParamValues(notification, normaliseLocale(locale));
  const wordsOf = (key: string): string => t.tUnsafe(channel === 'push' ? phoneWords(key) : key, params);
  const bodyCore = wordsOf(notification.bodyKey);
  const footer = channel === 'push' ? null : t.t('notify.channel.footer');
  return {
    title: wordsOf(notification.titleKey),
    body: footer ? `${bodyCore}\n\n${footer}` : bodyCore,
    footer: footer || null,
  };
}

/** What somebody has, moved or could lose. A price is no secret: everybody sees the same one. */
const AMOUNTS: ReadonlySet<string> = new Set(
  'qty ofTotal amount result fee stillOpen cost left before was used value margin asked contracts notional'.split(' '),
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
  const params = toParamValues(notification, normaliseLocale(locale));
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
