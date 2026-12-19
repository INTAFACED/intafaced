import { describe, expect, it } from 'vitest';
import { registryFault, untilRegistryAnswers } from './registry-retry.mjs';

// What J-home-ia-11 #1's `docker compose up --build --detach --wait` printed when Docker Hub answered nats' manifest
// with a 500 and the step went red as `BLOCKED compose_seed`. Replayed below.
const HUB_500 = {
  status: 1,
  out: [
    ' nats Error Head "https://registry-1.docker.io/v2/library/nats/manifests/2.10-alpine": received unexpected HTTP status: 500 Internal Server Error',
    'Error response from daemon: Head "https://registry-1.docker.io/v2/library/nats/manifests/2.10-alpine": received unexpected HTTP status: 500 Internal Server Error',
  ].join('\n'),
};
// What the same compose up printed in run 49900694690 when Docker Hub refused the pull with its rate limit.
const HUB_429 = {
  status: 1,
  out: [
    ' nats Error Head "https://registry-1.docker.io/v2/library/nats/manifests/2.10-alpine": toomanyrequests: too many failed login attempts for username or IP address',
    'Error response from daemon: Head "https://registry-1.docker.io/v2/library/nats/manifests/2.10-alpine": toomanyrequests: too many failed login attempts for username or IP address',
  ].join('\n'),
};
const UP = { status: 0, out: ' Container intafaced-tester-journey-nats-1  Healthy' };
const OURS = { status: 1, out: 'dependency failed to start: container intafaced-tester-journey-postgres-1 is unhealthy' };

/** A compose run that meets the registry fault `faults` times, then answers `answer`; counts the runs and the waits. */
function hub(faults, answer = UP, fault = HUB_500) {
  const seen = { runs: 0, waits: [] };
  return {
    seen,
    attempt: () => (seen.runs++ < faults ? fault : answer),
    wait: async (ms) => {
      seen.waits.push(ms);
    },
  };
}

describe('untilRegistryAnswers', () => {
  // Catches: Docker Hub's 500 on an image pull turning J-home-ia-11 #1 red on a PR that never touched it; only a
  // registry fault shows it, which no stack run on a healthy Docker Hub, type or lint sees.
  it("runs compose up again after Docker Hub's 500, and names the registry when the fault outlasts every try", async () => {
    const h = hub(2);
    await expect(untilRegistryAnswers(h.attempt, { wait: h.wait })).resolves.toEqual(UP);
    expect(h.seen).toEqual({ runs: 3, waits: [15_000, 30_000] });
    const down = hub(9);
    await expect(untilRegistryAnswers(down.attempt, { wait: down.wait })).resolves.toEqual({ ...HUB_500, registry: true });
    expect(down.seen).toEqual({ runs: 4, waits: [15_000, 30_000, 60_000] });
    expect(registryFault('Get "https://registry-1.docker.io/v2/": net/http: TLS handshake timeout')).toBe(true);
  });

  // Catches: Docker Hub's rate limit (toomanyrequests) failing J-home-ia-11 #1 at once in run 49900694690, with no wait
  // and no second run, because only its 5xx counted as the registry's fault.
  it("waits out Docker Hub's rate limit with longer waits, and names the registry when it outlasts every try", async () => {
    const h = hub(2, UP, HUB_429);
    await expect(untilRegistryAnswers(h.attempt, { wait: h.wait })).resolves.toEqual(UP);
    expect(h.seen).toEqual({ runs: 3, waits: [60_000, 120_000] });
    const down = hub(9, UP, HUB_429);
    await expect(untilRegistryAnswers(down.attempt, { wait: down.wait })).resolves.toEqual({ ...HUB_429, registry: true });
    expect(down.seen).toEqual({ runs: 4, waits: [60_000, 120_000, 240_000] });
    expect(
      registryFault(
        'Error response from daemon: Head "https://registry-1.docker.io/v2/library/postgres/manifests/16-alpine": toomanyrequests: You have reached your unauthenticated pull rate limit.',
      ),
    ).toBe(true);
  });

  // Catches: a widened fault match running our own failure (an unhealthy service, a broken build, a missing tag) again,
  // so the step waits minutes and its red reads as Docker Hub's; the journey run only sees it as a slow, misnamed red.
  it('never runs again on a failure of our own: it comes back at once, as it is', async () => {
    const h = hub(0, OURS);
    await expect(untilRegistryAnswers(h.attempt, { wait: h.wait })).resolves.toEqual(OURS);
    expect(h.seen).toEqual({ runs: 1, waits: [] });
    expect(registryFault('failed to solve: process "/bin/sh -c pnpm build" did not complete successfully: exit code: 1')).toBe(false);
    expect(registryFault('Head "https://registry-1.docker.io/v2/library/nats/manifests/9.9": 404 Not Found')).toBe(false);
  });
});
