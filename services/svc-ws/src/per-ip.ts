import { isPublishedConnectionCeiling } from './max-connections.js';

export const PER_IP_CAP = 'ws.per_ip_cap' as const;
export const PER_IP_CAP_UNSET = 'ws.per_ip_cap_unset' as const;
export const IP_BANNED = 'ws.ip_banned' as const;

export type PerIpRefusal = typeof PER_IP_CAP | typeof PER_IP_CAP_UNSET | typeof IP_BANNED;

export interface PerIpPolicy {
  readonly maxConnections: number | undefined;
  readonly stormsBeforeBan: number | undefined;
  readonly banSeconds: number | undefined;
}

export interface PerIpPolicyView {
  readonly maxConnections: number | null;
  readonly stormsBeforeBan: number | null;
  readonly banSeconds: number | null;
  readonly cap: 'set' | 'unset';
  readonly ban: 'set' | 'unset';
}

export type PerIpAdmission = { readonly ok: true; readonly release: () => void } | { readonly ok: false; readonly code: PerIpRefusal };

interface AddressState {
  open: number;
  storms: number;
  lastStormAt: number;
  bannedUntil: number;
}

export class PerIpGuard {
  readonly #policy: PerIpPolicy;
  readonly #clock: () => number;
  readonly #addresses = new Map<string, AddressState>();

  constructor(policy: PerIpPolicy, clock: () => number = Date.now) {
    this.#policy = policy;
    this.#clock = clock;
  }

  get banEnabled(): boolean {
    return isPublishedConnectionCeiling(this.#policy.stormsBeforeBan) && isPublishedConnectionCeiling(this.#policy.banSeconds);
  }

  view(): PerIpPolicyView {
    const { maxConnections, stormsBeforeBan, banSeconds } = this.#policy;
    const cap = isPublishedConnectionCeiling(maxConnections);
    return {
      maxConnections: cap ? maxConnections : null,
      stormsBeforeBan: isPublishedConnectionCeiling(stormsBeforeBan) ? stormsBeforeBan : null,
      banSeconds: isPublishedConnectionCeiling(banSeconds) ? banSeconds : null,
      cap: cap ? 'set' : 'unset',
      ban: this.banEnabled ? 'set' : 'unset',
    };
  }

  admit(address: string | null): PerIpAdmission {
    const max = this.#policy.maxConnections;
    if (!isPublishedConnectionCeiling(max)) return { ok: false, code: PER_IP_CAP_UNSET };
    const key = address ?? 'unknown';
    const now = this.#clock();
    const state = this.#addresses.get(key) ?? { open: 0, storms: 0, lastStormAt: 0, bannedUntil: 0 };
    this.#addresses.set(key, state);

    if (state.bannedUntil > now) return { ok: false, code: IP_BANNED };
    if (state.open >= max) {
      this.#storm(state, now);
      return { ok: false, code: PER_IP_CAP };
    }
    state.open += 1;
    let released = false;
    return {
      ok: true,
      release: () => {
        if (released) return;
        released = true;
        state.open = Math.max(0, state.open - 1);
        this.#forgetIfIdle(key, state);
      },
    };
  }

  #storm(state: AddressState, now: number): void {
    if (!this.banEnabled) return;
    const banMs = (this.#policy.banSeconds as number) * 1000;
    if (state.storms > 0 && now - state.lastStormAt >= banMs) state.storms = 0;
    state.storms += 1;
    state.lastStormAt = now;
    if (state.storms >= (this.#policy.stormsBeforeBan as number)) {
      state.bannedUntil = now + banMs;
      state.storms = 0;
    }
    for (const [key, other] of this.#addresses) {
      if (other.open === 0 && other.bannedUntil <= now && now - other.lastStormAt >= banMs) this.#addresses.delete(key);
    }
  }

  get tracked(): number {
    return this.#addresses.size;
  }

  #forgetIfIdle(key: string, state: AddressState): void {
    if (state.open > 0 || state.bannedUntil > this.#clock() || state.storms > 0) return;
    this.#addresses.delete(key);
  }
}
