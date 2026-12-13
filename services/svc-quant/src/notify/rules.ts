import type { QuantAlertField, QuantNotifyChannel } from '@intafaced/contracts';
import {
  QUANT_ALERT_FIELDS,
  QUANT_ALERT_TEMPLATE_MAX,
  QUANT_NOTIFY_CHANNELS,
  QUANT_NOTIFY_UNAVAILABLE_CHANNELS,
} from '@intafaced/contracts/quant-algo';
import { QUANT_ALERT_TEMPLATE_INVALID, QUANT_NOTIFY_CHANNEL_UNAVAILABLE, QuantError } from '../errors.js';

const FIELD = /\{([^{}]*)\}/g;

export function checkTemplate(raw: string): string {
  const template = raw.trim();
  if (!template) throw new QuantError(QUANT_ALERT_TEMPLATE_INVALID, 'template — write the message the alert sends');
  if (template.length > QUANT_ALERT_TEMPLATE_MAX) {
    throw new QuantError(QUANT_ALERT_TEMPLATE_INVALID, `template — at most ${QUANT_ALERT_TEMPLATE_MAX} characters`);
  }
  for (const match of template.matchAll(FIELD)) {
    const name = match[1]!.trim();
    if (!(QUANT_ALERT_FIELDS as readonly string[]).includes(name)) {
      throw new QuantError(
        QUANT_ALERT_TEMPLATE_INVALID,
        `template — {${name}} is not a field; use ${QUANT_ALERT_FIELDS.map((f) => `{${f}}`).join(', ')}`,
      );
    }
  }
  if (/[{}]/.test(template.replace(FIELD, ''))) {
    throw new QuantError(QUANT_ALERT_TEMPLATE_INVALID, 'template — a brace is not closed; a field is written {name}');
  }
  return template;
}

export function renderTemplate(template: string, values: Readonly<Record<QuantAlertField, string>>): string {
  return template.replace(FIELD, (_, name: string) => values[name.trim() as QuantAlertField] ?? '');
}

export function checkChannels(raw: readonly string[]): QuantNotifyChannel[] {
  const chosen = new Set<QuantNotifyChannel>(['inapp']);
  for (const value of raw) {
    const channel = value.trim();
    if ((QUANT_NOTIFY_UNAVAILABLE_CHANNELS as readonly string[]).includes(channel)) {
      throw new QuantError(
        QUANT_NOTIFY_CHANNEL_UNAVAILABLE,
        `${channel} — no outbound sender exists for this channel in this build; nothing was saved`,
      );
    }
    if (!(QUANT_NOTIFY_CHANNELS as readonly string[]).includes(channel)) {
      throw new QuantError('quant.params_invalid', `channels — ${channel || 'blank'} is not a channel`);
    }
    chosen.add(channel as QuantNotifyChannel);
  }
  return QUANT_NOTIFY_CHANNELS.filter((channel) => chosen.has(channel));
}

export function alertKey(strategyId: string, accountId: string, ordinal: number): string {
  return `quant.alert:${strategyId}:${accountId}:${ordinal}`;
}

export function fillEventId(alertId: string, runId: string, seq: number): string {
  return `quant.fill:${alertId}:${runId}:${seq}`;
}
