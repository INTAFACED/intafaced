/**
 * `docker compose up --build` pulls its images (and the build's base images) from Docker Hub. When the registry itself
 * fails, answering a 5xx or timing out, the pull refuses and nothing of ours ran: J-home-ia-11 #1 went red twice in a
 * row on PR #15183 when registry-1.docker.io answered nats' manifest with a 500 (#15195). Compose's own start is safe to
 * run again (it starts what is missing and leaves the rest), so a step does what a person would: waits and runs it
 * again, up to `tries` runs in all. Any other failure, and the last registry fault, comes back as it is.
 */
const REGISTRY_FAULT =
  /(?:registry-1\.docker\.io|auth\.docker\.io|docker\.io\/|production\.cloudflare\.docker\.com)[^\n]*(?:unexpected HTTP status: 5\d\d|\b5\d\d (?:Internal Server Error|Bad Gateway|Service Unavailable|Gateway Timeout)|TLS handshake timeout|i\/o timeout|connection reset by peer|Client\.Timeout exceeded)/;

/** True when a failed compose run's output says the image registry failed, not our build or our services. */
export const registryFault = (out) => REGISTRY_FAULT.test(out);

/** The waits between runs: 15 s, then 30 s, then 60 s. */
const waitMs = (n) => Math.min(15_000 * 2 ** (n - 1), 60_000);

/**
 * `attempt()` answers `{ status, out }`; the first run that does not fail on the registry, or the last registry fault
 * after `tries` runs with `registry: true` so its red names the outside blocker. `wait(ms)` waits between runs.
 */
export async function untilRegistryAnswers(attempt, { wait, tries = 4 }) {
  let res = attempt();
  for (let n = 1; n < tries && res.status !== 0 && registryFault(res.out); n++) {
    await wait(waitMs(n));
    res = attempt();
  }
  return res.status !== 0 && registryFault(res.out) ? { ...res, registry: true } : res;
}
