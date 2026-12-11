/**
 * Forge's one network step is the solc download it makes before compiling (svm, `solc_version` in
 * foundry.toml). A connection reset there failed CI on a commit that later passed unchanged
 * (intafaced#12232). This module decides when a forge run is retried: only a run that failed on that
 * download before any test ran. A run whose tests ran, fuzz findings included, is never retried.
 *
 * Pure, apart from the injected `run` and `sleep`, so its test needs no forge, Docker or network.
 */

/** Network failures reqwest (forge's HTTP client) prints when a download breaks. */
const NETWORK_FAILURE =
  /error decoding response body|error reading a body from connection|connection reset|error sending request|operation timed out|connection refused|dns error/i;

/** Text forge prints once it has a compiler and is compiling or running tests. */
const REACHED_TESTS = /Compiling \d+ files|No files changed, compilation skipped|Ran \d+ tests?|Ran \d+ test suites?/;

export const FORGE_ATTEMPTS = 3;

/** True when a failed forge run broke on its download before any compile or test ran. */
export function failedOnDownload(status, output) {
  if (status === 0) return false;
  return NETWORK_FAILURE.test(output) && !REACHED_TESTS.test(output);
}

/**
 * Runs `run()` (returns `{ status, output }`) until it passes or fails on something other than the
 * download, at most `attempts` times, waiting `waitMs * attempt` between tries. Returns the last result.
 */
export function runForgeWithRetry(run, { attempts = FORGE_ATTEMPTS, waitMs = 5000, sleep, log = () => {} } = {}) {
  let result = run();
  for (let attempt = 1; attempt < attempts && failedOnDownload(result.status, result.output); attempt += 1) {
    log(`forge: the solc download broke before any test ran (attempt ${attempt} of ${attempts}); retrying.`);
    sleep(waitMs * attempt);
    result = run();
  }
  return result;
}
