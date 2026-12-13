/**
 * svc-pay refuses a balance read 503 `pay.metrics_balance_unavailable` when its read of the ledger misses its budget
 * (READ_BUDGET in services/svc-pay/src/ledger-client.ts: 3 s a try, 5 s in all), and never answers a zero for it. A CI
 * runner that stalls longer than that (every process on the stack silent for seconds) makes the read miss it though the
 * ledger is up. A read changes nothing, so a journey's read refused that way is sent again after a second, up to
 * `tries` sends in all; a write is never sent again. Any other answer, and the last refusal, comes back as it is, so a
 * ledger that stays down still fails the step (J-merchant-07's first step stops it and reads the refusal).
 */
const PAY_BALANCE_UNAVAILABLE = 'pay.metrics_balance_unavailable';

const WAIT_MS = 1_000;

/** svc-pay's own code on a refusal, as tRPC carries it through Edge (`error.data.cause.code`). */
function balanceUnavailable(res) {
  const data = res.body?.error?.data;
  return res.status === 503 && (data?.cause?.code ?? data?.intafacedCode) === PAY_BALANCE_UNAVAILABLE;
}

/**
 * `send()` answers `{ status, body }` for one read; the first answer that is not svc-pay's balance refusal, or the last
 * refusal after `tries` sends. `wait(ms)` waits between sends.
 */
export async function untilBalanceRead(send, { wait, tries = 4 }) {
  let res = await send();
  for (let n = 1; n < tries && balanceUnavailable(res); n++) {
    await wait(WAIT_MS);
    res = await send();
  }
  return res;
}
