import { describe, expect, it } from 'vitest';
import { registryFault, untilRegistryAnswers } from './registry-retry.mjs';

// J-home-ia-11 #1's `docker compose up --build --detach --wait` on PR #15183 (run 48865823756, attempts 1 and 2):
// Docker Hub answered nats' manifest with a 500 and the step went red as `BLOCKED compose_seed` (#15195). Replayed below.
const HUB_500 = {
  status: 1,
  out: [
    ' nats Error Head "https://registry-1.docker.io/v2/library/nats/manifests/2.10-alpine": received unexpected HTTP status: 500 Internal Server Error',
    'Error response from daemon: Head "https://registry-1.docker.io/v2/library/nats/manifests/2.10-alpine": received unexpected HTTP status: 500 Internal Server Error',
  ].join('\n'),
};
const UP = { status: 0, out: ' Container intafaced-tester-journey-nats-1  Healthy' };
const OURS = { status: 1, out: 'dependency failed to start: container intafaced-tester-journey-postgres-1 is unhealthy' };

/** A compose run that meets the registry fault `faults` times, then answers `answer`; counts the runs and the waits. */
function hub(faults, answer = UP) {
  const seen = { runs: 0, waits: [] };
  return {
    seen,
    attempt: () => (seen.runs++ < faults ? HUB_500 : answer),
    wait: async (ms) => {
      seen.waits.push(ms);
    },
  };
}

describe('untilRegistryAnswers', () => {
  it("runs compose up again after Docker Hub's 500 and returns the healthy run, as #15195 needed", async () => {
    const h = hub(2);
    await expect(untilRegistryAnswers(h.attempt, { wait: h.wait })).resolves.toEqual(UP);
    expect(h.seen).toEqual({ runs: 3, waits: [15_000, 30_000] });
  });

  it('runs once, with no wait, when the first run starts', async () => {
    const h = hub(0);
    await expect(untilRegistryAnswers(h.attempt, { wait: h.wait })).resolves.toEqual(UP);
    expect(h.seen).toEqual({ runs: 1, waits: [] });
  });

  it('never runs again on a failure of our own: it comes back as it is', async () => {
    const h = hub(0, OURS);
    await expect(untilRegistryAnswers(h.attempt, { wait: h.wait })).resolves.toEqual(OURS);
    expect(h.seen.runs).toBe(1);
  });

  it('stops after the tries and names the last fault as the registry', async () => {
    const h = hub(9);
    await expect(untilRegistryAnswers(h.attempt, { wait: h.wait })).resolves.toEqual({ ...HUB_500, registry: true });
    expect(h.seen).toEqual({ runs: 4, waits: [15_000, 30_000, 60_000] });
  });
});

describe('registryFault', () => {
  it("reads Docker Hub's 5xx and timeouts as the registry's, and our own failures as ours", () => {
    expect(registryFault(HUB_500.out)).toBe(true);
    expect(registryFault('Get "https://registry-1.docker.io/v2/": net/http: TLS handshake timeout')).toBe(true);
    expect(registryFault(OURS.out)).toBe(false);
    expect(registryFault('failed to solve: process "/bin/sh -c pnpm build" did not complete successfully: exit code: 1')).toBe(false);
    expect(registryFault('Head "https://registry-1.docker.io/v2/library/nats/manifests/9.9": 404 Not Found')).toBe(false);
  });
});
