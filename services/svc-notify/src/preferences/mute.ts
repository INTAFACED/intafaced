export type NotifySeverity = 'info' | 'action' | 'critical';
export type MuteableChannel = 'email' | 'push' | 'sms';

export interface ChannelMutePrefs {
  readonly muted: ReadonlySet<MuteableChannel>;
}

export const EMPTY_MUTE_PREFS: ChannelMutePrefs = { muted: new Set() };

export function isChannelMuted(prefs: ChannelMutePrefs, channel: MuteableChannel, severity: NotifySeverity): boolean {
  if (severity === 'critical') return false;
  return prefs.muted.has(channel);
}

export type MuteUpdateErrorCode = 'preference.critical_cannot_mute' | 'preference.invalid_channel';

class MuteUpdateError extends Error {
  constructor(
    message: string,
    readonly code: MuteUpdateErrorCode,
  ) {
    super(message);
    this.name = 'MuteUpdateError';
  }
}

export function applyMuteToggle(current: ChannelMutePrefs, input: { channel: string; muted: boolean }): ChannelMutePrefs {
  const ch = input.channel;
  if (ch !== 'email' && ch !== 'push' && ch !== 'sms') {
    throw new MuteUpdateError(`Channel ${ch} is not muteable`, 'preference.invalid_channel');
  }
  const next = new Set(current.muted);
  if (input.muted) next.add(ch);
  else next.delete(ch);
  return { muted: next };
}

export interface MuteStore {
  get(userId: string): Promise<ChannelMutePrefs>;
  setMuted(userId: string, channel: MuteableChannel, muted: boolean): Promise<ChannelMutePrefs>;
}

export class MemoryMuteStore implements MuteStore {
  private readonly byUser = new Map<string, Set<MuteableChannel>>();

  async get(userId: string): Promise<ChannelMutePrefs> {
    const s = this.byUser.get(userId);
    return { muted: new Set(s ?? []) };
  }

  async setMuted(userId: string, channel: MuteableChannel, muted: boolean): Promise<ChannelMutePrefs> {
    const cur = await this.get(userId);
    const next = applyMuteToggle(cur, { channel, muted });
    this.byUser.set(userId, new Set(next.muted));
    return next;
  }

  async isMuted(userId: string, channel: MuteableChannel): Promise<boolean> {
    return (await this.get(userId)).muted.has(channel);
  }

  async muteCount(userId: string): Promise<number> {
    return (await this.get(userId)).muted.size;
  }
}
