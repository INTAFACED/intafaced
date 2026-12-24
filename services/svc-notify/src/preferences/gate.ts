import type { MuteableChannel, NotifySeverity } from './mute.js';
import type { CategoryPrefs } from './categories.js';

export function planOutOfApp(categories: CategoryPrefs) {
  return async (input: { userId: string; kind: string; channel: MuteableChannel; severity: NotifySeverity }): Promise<'send' | 'muted'> =>
    input.severity === 'critical' || (await categories.allows(input.userId, input.kind, input.channel)) ? 'send' : 'muted';
}
