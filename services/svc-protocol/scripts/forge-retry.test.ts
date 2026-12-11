import { describe, expect, it } from 'vitest';
import { FORGE_ATTEMPTS, failedOnDownload, runForgeWithRetry } from './forge-retry.mjs';

/** The exact output of the failing run in intafaced#12232 (job 142865912258). */
const RESET = [
  'Error: error decoding response body',
  '',
  'Context:',
  '- Error #0: request or response body error',
  '- Error #1: error reading a body from connection',
  '- Error #2: connection reset',
].join('\n');

const FUZZ_FAIL = [
  'Compiling 3 files with Solc 0.8.28',
  'Ran 4 tests for test/forge/Vault.t.sol:VaultTest',
  '[FAIL: connection reset in revert reason] testFuzz_withdraw(uint256) (runs: 12)',
].join('\n');

function scripted(results: { status: number; output: string }[]) {
  let calls = 0;
  const waits: number[] = [];
  const run = () => results[Math.min(calls++, results.length - 1)];
  const recordWait = (ms: number) => void waits.push(ms);
  return { run, recordWait, waits, calls: () => calls };
}

describe('forge retry (intafaced#12232)', () => {
  it('names the connection reset before any test ran as a download failure', () => {
    expect(failedOnDownload(1, RESET)).toBe(true);
  });

  it('never names a run whose tests ran as a download failure, whatever its text', () => {
    expect(failedOnDownload(1, FUZZ_FAIL)).toBe(false);
    expect(failedOnDownload(0, RESET)).toBe(false);
    expect(failedOnDownload(1, 'Error: Compiler run failed')).toBe(false);
  });

  it('retries the reset and passes when the next download succeeds', () => {
    const s = scripted([
      { status: 1, output: RESET },
      { status: 0, output: 'Ran 4 tests' },
    ]);
    expect(runForgeWithRetry(s.run, { sleep: s.recordWait, waitMs: 10 }).status).toBe(0);
    expect(s.calls()).toBe(2);
    expect(s.waits).toEqual([10]);
  });

  it('stops after its attempts and returns the reset when the network stays down', () => {
    const s = scripted([{ status: 1, output: RESET }]);
    const result = runForgeWithRetry(s.run, { sleep: s.recordWait, waitMs: 10 });
    expect(result).toEqual({ status: 1, output: RESET });
    expect(s.calls()).toBe(FORGE_ATTEMPTS);
    expect(s.waits).toEqual([10, 20]);
  });

  it('runs a failing fuzz test once: a real finding is never retried away', () => {
    const s = scripted([
      { status: 1, output: FUZZ_FAIL },
      { status: 0, output: 'Ran 4 tests' },
    ]);
    expect(runForgeWithRetry(s.run, { sleep: s.recordWait }).status).toBe(1);
    expect(s.calls()).toBe(1);
    expect(s.waits).toEqual([]);
  });
});
