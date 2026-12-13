export const ADOPT_CONFIG_ATTEMPTS = 5;
export const ADOPT_CONFIG_BACKOFF_CAP_MS = 16_000;

export function adoptConfigBackoffMs(failedAttempt: number): number {
  const shift = Math.max(0, failedAttempt - 1);
  const delay = 1_000 * 2 ** Math.min(shift, 16);
  return Math.min(ADOPT_CONFIG_BACKOFF_CAP_MS, delay);
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function retryAdoptConfig(
  adopt: () => Promise<void>,
  onFailure: (error: unknown, attempt: number) => void,
  sleep: (ms: number) => Promise<void> = defaultSleep,
): Promise<void> {
  for (let attempt = 1; attempt <= ADOPT_CONFIG_ATTEMPTS; attempt += 1) {
    try {
      await adopt();
      return;
    } catch (error) {
      onFailure(error, attempt);
      if (attempt === ADOPT_CONFIG_ATTEMPTS) return;
      await sleep(adoptConfigBackoffMs(attempt));
    }
  }
}
