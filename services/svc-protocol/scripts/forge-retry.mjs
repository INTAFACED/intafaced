const NETWORK_FAILURE =
  /error decoding response body|error reading a body from connection|connection reset|error sending request|operation timed out|connection refused|dns error/i;

const REACHED_TESTS = /Compiling \d+ files|No files changed, compilation skipped|Ran \d+ tests?|Ran \d+ test suites?/;

export const FORGE_ATTEMPTS = 3;

export function failedOnDownload(status, output) {
  if (status === 0) return false;
  return NETWORK_FAILURE.test(output) && !REACHED_TESTS.test(output);
}

export function runForgeWithRetry(run, { attempts = FORGE_ATTEMPTS, waitMs = 5000, sleep, log = () => {} } = {}) {
  let result = run();
  for (let attempt = 1; attempt < attempts && failedOnDownload(result.status, result.output); attempt += 1) {
    log(`forge: the solc download broke before any test ran (attempt ${attempt} of ${attempts}); retrying.`);
    sleep(waitMs * attempt);
    result = run();
  }
  return result;
}
