import type { SecurityLogEvent } from '@intafaced/contracts/identity-security-log-procedures';
import type { IconName } from '@intafaced/ui/app';
import { num } from '../../../data';
import { compareDecimal } from '../../../data/decimal';
import type { FleetAgent } from '../../more';
import type { accountScreenCopy } from './copy';

type T = ReturnType<typeof accountScreenCopy.useCopy>['t'];
export type LogLine = { id: string; at: string; icon: IconName; name: string; device: string | null; extra: string | null };

export const onPhone = (userAgent: string | null) => /Android|iPhone|iPad|Mobile/i.test(userAgent ?? '');

const SIGNED_IN = {
  password: 'Signed in password',
  email_code: 'Signed in email',
  passkey: 'Signed in passkey',
  linked: 'Signed in linked',
  new_device: 'Signed in new device',
  sign_up: 'Account opened',
} as const;

const CHANGED = {
  totp_added: ['shield', 'Two-factor on'],
  totp_removed: ['shield', 'Two-factor off'],
  totp_replaced: ['shield', 'Two-factor changed'],
  passkey_added: ['key', 'Passkey added'],
  passkey_removed: ['key', 'Passkey removed'],
  password_changed: ['lock', 'Password changed'],
  new_device: ['phone', 'New device approved'],
  account_frozen: ['lock', 'Account frozen'],
  account_unfrozen: ['lock', 'Account unfrozen'],
} as const;

const KEYS = {
  api_key_created: ['key', 'API key created'],
  api_key_revoked: ['key', 'API key ended'],
  agent_key_created: ['agent', 'Agent connected'],
  agent_key_revoked: ['agent', 'Agent disconnected'],
} as const;

function lineOf(event: SecurityLogEvent, t: T): LogLine {
  const base = { id: event.id, at: event.at, device: null, extra: null };
  const { kind } = event;
  if (kind === 'signed_in')
    return {
      ...base,
      icon: onPhone(event.userAgent) ? 'phone' : 'laptop',
      name: t(event.method ? SIGNED_IN[event.method] : 'Signed in plain'),
      device: event.userAgent ? t(onPhone(event.userAgent) ? 'Phone' : 'Laptop') : null,
    };
  if (kind in KEYS) {
    const [icon, words] = KEYS[kind as keyof typeof KEYS];
    return { ...base, icon, name: t(words, { name: event.subject ?? '' }) };
  }
  const [icon, words] = CHANGED[kind as keyof typeof CHANGED];
  return { ...base, icon, name: t(words) };
}

function limitLines(agents: readonly FleetAgent[], t: T): LogLine[] {
  return agents.flatMap((agent) => {
    const set = agent.allowances.filter((one) => one.activeAt).sort((a, b) => Date.parse(a.activeAt!) - Date.parse(b.activeAt!));
    return set.map((one, i) => {
      const before = set[i - 1];
      const change = before && before.asset === one.asset ? compareDecimal(one.amount, before.amount) : null;
      return {
        id: `limit:${one.allowanceId}`,
        at: one.activeAt!,
        icon: 'agent' as const,
        name: t(change === null || change === 0 ? 'Agent limit set' : change > 0 ? 'Agent limit raised' : 'Agent limit lowered', {
          name: agent.name,
        }),
        device: null,
        extra: change
          ? t('Limit from to', { from: num.coin(before!.amount), to: num.coin(one.amount), asset: one.asset })
          : t('Limit of', { amount: num.coin(one.amount), asset: one.asset }),
      };
    });
  });
}

export const logLines = (events: readonly SecurityLogEvent[], agents: readonly FleetAgent[], t: T): LogLine[] =>
  [...events.map((event) => lineOf(event, t)), ...limitLines(agents, t)].sort(
    (a, b) => Date.parse(b.at) - Date.parse(a.at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
