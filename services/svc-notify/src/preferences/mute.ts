/**
 * NOTIFICATION PREFERENCES — mute law (TRK-ops.notifications residual).
 *
 * Product open question from the TRK pack: can users silence critical?
 * Stage answer: **no**. Critical (margin / safety) always fans out when a
 * target exists; mute applies only to `info` and `action`.
 *
 * Prefs are durable (`notify.channel_mutes` via PostgresMuteStore). Digest
 * cadence remains a separate residual and is not wired into dispatch.
 */

export type NotifySeverity = 'info' | 'action' | 'critical';
export type MuteableChannel = 'email' | 'push' | 'sms';

export interface ChannelMutePrefs {
  /** Channels the user has muted for non-critical traffic. */
  readonly muted: ReadonlySet<MuteableChannel>;
}

export const EMPTY_MUTE_PREFS: ChannelMutePrefs = { muted: new Set() };

/**
 * Pure: may we attempt out-of-app delivery given severity + prefs?
 * In-app is never muted by this law (inbox always lands).
 */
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

/** Apply a mute toggle. Refuses any API that claims to mute "critical" as a channel. */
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

/**
 * Who holds mute prefs.
 *
 * Production uses Postgres (`PostgresMuteStore`) so a restart cannot silently
 * unmute. Tests use `MemoryMuteStore`. Both are async so dispatch and the API
 * share one shape — a sync memory store would let prod drift into a second path.
 */
export interface MuteStore {
  get(userId: string): Promise<ChannelMutePrefs>;
  setMuted(userId: string, channel: MuteableChannel, muted: boolean): Promise<ChannelMutePrefs>;
}

/** In-memory prefs for unit tests (and harnesses that skip Postgres). */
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

  /**
   * L3 — whether channel is muted for user. Missing prefs → false (never invent mute).
   */
  async isMuted(userId: string, channel: MuteableChannel): Promise<boolean> {
    return (await this.get(userId)).muted.has(channel);
  }

  /**
   * L3 — muted channel count for user. Missing → 0.
   */
  async muteCount(userId: string): Promise<number> {
    return (await this.get(userId)).muted.size;
  }
}
