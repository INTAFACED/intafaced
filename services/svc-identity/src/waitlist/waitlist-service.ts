import { assertEnabled, type FlagContext } from '@intafaced/config';
import { WaitlistStoreError, type WaitlistEntry, type WaitlistStore, type WaitlistWave } from './waitlist-store.js';

const WAVE_FLAG_KEY = 'waitlist.enabled';

/** Joining answers on a multiple of this, so how long it took doesn't tell a new address from a known one. */
const ENROLL_ANSWER_STEP_MS = 250;

export interface AnswerClock {
  now(): number;
  wait(ms: number): Promise<void>;
}

const realClock: AnswerClock = {
  now: () => performance.now(),
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export function parseWaveSize(raw: string | undefined): number | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  if (!/^[1-9]\d*$/.test(value) || Number(value) > 100_000) {
    throw new Error('IDENTITY_WAITLIST_WAVE_SIZE must be a whole number from 1 to 100000');
  }
  return Number(value);
}

export class WaitlistError extends Error {
  constructor(
    message: string,
    readonly code:
      | 'waitlist.unbuilt'
      | 'waitlist.invalid'
      | 'waitlist.unknown_referrer'
      | 'waitlist.wave_unknown'
      | 'waitlist.wave_empty'
      | 'waitlist.email_unverified'
      | 'drop.wave_unset',
  ) {
    super(message);
    this.name = 'WaitlistError';
  }
}

export type WaitlistPosition = {
  readonly position: number;
  readonly referralCode: string;
  readonly referredCount: number;
  readonly queueLength: number;
  readonly rank: number | null;
  readonly waiting: number;
  readonly release: { readonly waveNumber: number; readonly releasedAt: Date } | null;
};

export type WaitlistWaves = {
  readonly waveSize: number | null;
  readonly nextWave: number;
  readonly waiting: number;
  readonly waves: readonly WaitlistWave[];
};

export type WaitlistList = {
  readonly total: number;
  readonly entries: readonly WaitlistEntry[];
};

export class WaitlistService {
  constructor(
    private readonly store: WaitlistStore,
    private readonly flags: FlagContext,
    private readonly settings: { readonly waveSize?: number | undefined; readonly clock?: AnswerClock } = {},
  ) {}

  async enroll(input: { email: string; referralCode?: string | undefined }): Promise<{ accepted: true }> {
    this.assertWaitlist();
    const trimmed = input.referralCode?.trim();
    const referredBy = trimmed ? trimmed : null;
    if (referredBy) this.assertReferralQueue();
    return this.answerOnTheStep(async () => {
      try {
        await this.store.enroll({ email: input.email, referredBy });
      } catch (err) {
        throw mapStoreError(err);
      }
      return { accepted: true };
    });
  }

  async mine(self: () => Promise<{ email: string; emailVerified: boolean } | null>): Promise<WaitlistPosition | null> {
    this.assertWaitlist();
    const account = await self();
    if (account === null) return null;
    if (!account.emailVerified) {
      throw new WaitlistError('Confirm your email to see your place in the queue', 'waitlist.email_unverified');
    }
    let entry: WaitlistEntry | null;
    try {
      entry = await this.store.getByEmail(account.email);
    } catch (err) {
      throw mapStoreError(err);
    }
    return entry ? this.placeOf(entry) : null;
  }

  async waves(): Promise<WaitlistWaves> {
    this.assertWaitlist();
    const [waves, waiting] = await Promise.all([this.store.waves(), this.store.waitingCount()]);
    return { waveSize: this.settings.waveSize ?? null, nextWave: waves.length + 1, waiting, waves };
  }

  async release(
    input: { waveNumber: number; releasedBy: string },
    authorize: (size: number) => Promise<{ approverId: string }>,
  ): Promise<{ wave: WaitlistWave; created: boolean }> {
    this.assertWaitlist();
    const size = this.settings.waveSize;
    if (!size) throw new WaitlistError('The wave size is not set; no wave is released', 'drop.wave_unset');
    const [waves, waiting] = await Promise.all([this.store.waves(), this.store.waitingCount()]);
    const existing = waves.find((w) => w.waveNumber === input.waveNumber);
    if (existing) return { wave: existing, created: false };
    if (input.waveNumber !== waves.length + 1) {
      throw new WaitlistError(`The next wave is ${waves.length + 1}`, 'waitlist.wave_unknown');
    }
    if (waiting === 0) throw new WaitlistError('Nobody is waiting to be released', 'waitlist.wave_empty');
    const { approverId } = await authorize(size);
    try {
      return await this.store.releaseWave({
        waveNumber: input.waveNumber,
        size,
        flagKey: WAVE_FLAG_KEY,
        releasedBy: input.releasedBy,
        approvedBy: approverId,
      });
    } catch (err) {
      throw mapStoreError(err);
    }
  }

  async list(input: { limit: number; offset: number }): Promise<WaitlistList> {
    this.assertWaitlist();
    return this.store.list(input);
  }

  private async placeOf(entry: WaitlistEntry): Promise<WaitlistPosition> {
    const [standing, queueLength] = await Promise.all([this.store.standing(entry), this.store.count()]);
    return {
      position: entry.position,
      referralCode: entry.referralCode,
      referredCount: entry.referredCount,
      queueLength,
      ...standing,
    };
  }

  private async answerOnTheStep<T>(work: () => Promise<T>): Promise<T> {
    const clock = this.settings.clock ?? realClock;
    const started = clock.now();
    try {
      return await work();
    } finally {
      const took = clock.now() - started;
      const answerAt = Math.max(1, Math.ceil(took / ENROLL_ANSWER_STEP_MS)) * ENROLL_ANSWER_STEP_MS;
      await clock.wait(answerAt - took);
    }
  }

  private assertWaitlist(): void {
    assertEnabled('waitlist.enabled', this.flags);
  }

  private assertReferralQueue(): void {
    assertEnabled('referral.queue', this.flags);
  }
}

function mapStoreError(err: unknown): WaitlistError {
  if (err instanceof WaitlistError) return err;
  if (err instanceof WaitlistStoreError) {
    return new WaitlistError(err.message, err.code);
  }
  throw err;
}
