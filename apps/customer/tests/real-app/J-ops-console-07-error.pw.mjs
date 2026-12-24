// World: stack, restart
import { expect, test } from './journey.mjs';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { ROOT, STACK_PORTS } from './stack.mjs';
import {
  alertsOf,
  awaitAlerts,
  createReconDesk,
  ledgerOutside,
  openAlert,
  openAlerts,
  openLedger,
  putOutsideBack,
  requireTreasury,
  setPolicy,
  storedRun,
} from './recon-controls.mjs';

// J-ops-console-07 (OPS-reconciliation-04), the ERROR half of step #10, on its own founder sign-in: it shares no control and
// no alert with #9 or the rest of #10 (J-ops-console-07-resolve.pw.mjs), so it runs beside them on another machine.

const tag = randomUUID().slice(0, 8);
const { founders, define, twoFounderRun, lifecycle } = createReconDesk(tag);

// A step that fails or times out never reaches its own finally, so the hooks put the ledger back before the next step.
test.beforeAll(putOutsideBack);
test.afterEach(putOutsideBack);

/**
 * Delivers one `ledger.reconciliation_run.failed` envelope to the stack's bus twice, under two message ids so the stream keeps
 * both, as a redelivery after a lost acknowledgement reaches svc-ops. The stack's ledger raises this only when its platform
 * reconcile run cannot finish, which no TEST step can cause, so the journey sends a LOCAL TEST one (its run id says so).
 * Then it waits until svc-ops' durable consumer has acknowledged both messages, and returns the stream sequences and the
 * consumer's state, so the journey can show the second delivery was read and handled, not still in flight.
 */
function deliverRunFailedTwice(key) {
  const code = `
    import { connect } from 'nats';
    import { buildEnvelope, encodeEnvelope } from './dist/index.js';
    const env = buildEnvelope(
      'ledgerReconciliationRunFailed',
      { errorCode: 'ledger.reconcile_source_unavailable', phase: 'snapshot', consecutiveIncomplete: 1, runId: 'LOCAL TEST ' + process.env.EVENT_KEY },
      'ledger',
      { idempotencyKey: process.env.EVENT_KEY },
    );
    const nc = await connect({ servers: process.env.NATS_URL });
    const js = nc.jetstream();
    const acks = [];
    for (const n of [1, 2]) acks.push(await js.publish(env.subject, encodeEnvelope(env), { msgID: env.idempotencyKey + ':delivery:' + n }));
    const jsm = await nc.jetstreamManager();
    const seqs = acks.map((a) => a.seq);
    let info;
    for (let i = 0; i < 60; i++) {
      info = await jsm.consumers.info(acks[0].stream, 'ops-recon-run-failed');
      if (info.ack_floor.stream_seq >= Math.max(...seqs) && info.num_ack_pending === 0) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    console.log(JSON.stringify({ seqs, duplicate: acks.some((a) => a.duplicate), ackFloor: info.ack_floor.stream_seq, ackPending: info.num_ack_pending }));
    await nc.drain();`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: path.join(ROOT, 'packages', 'events'),
    env: { ...process.env, NATS_URL: `nats://127.0.0.1:${STACK_PORTS.nats}`, EVENT_KEY: key },
    encoding: 'utf8',
    timeout: 60_000,
  });
  if (r.status !== 0) throw new Error(`delivering the run-failed event twice failed: ${(r.stderr || r.stdout).slice(0, 500)}`);
  return JSON.parse(r.stdout.trim().split('\n').pop());
}

test('J-ops-console-07 #10 an ERROR run is a platform alert, and a run-failed event received twice is stored once', async ({
  browser,
  stepPicture,
}) => {
  test.setTimeout(900_000);
  const { a } = await founders(browser);
  // A run that cannot finish: an outside-balance control read from an address nothing answers is ERROR. svc-ops raises
  // one platform alert for it, never a finance alert, and it offers no resolve or accept.
  const section = await openLedger(a);
  await requireTreasury(section);
  let errorId;
  try {
    errorId = await define(section, {
      template: 'outside_balance',
      explanation: `LOCAL TEST outside balance ERROR ${tag}`,
      fill: (f) => setPolicy(f, { tolerance: '0' }),
    });
    try {
      ledgerOutside(true);
      const errorRun = await twoFounderRun(errorId);
      expect(errorRun).toMatch(/Run [0-9a-f-]{36}: ERROR\./);
      expect(await storedRun(a, errorId, errorRun, 'ERROR')).toContain('ledger.reconcile_source_unavailable');
    } finally {
      ledgerOutside(false);
    }
    const [platform] = await awaitAlerts(a, errorId, (rows) => rows.length > 0, 'svc-ops raises the ERROR run’s alert');
    const errorRows = await alertsOf(a, errorId);
    expect(errorRows, 'one alert for the ERROR run, and no finance alert').toHaveLength(1);
    expect(platform).toMatchObject({ state: 'open', cause: 'error', team: 'platform', asset: '' });
    const errorDetail = await openAlert(a, platform.id);
    await expect(errorDetail).toHaveAttribute('data-team', 'platform');
    await expect(errorDetail.getByTestId('alert-team')).toHaveText('Platform team: the run could not finish');
    await expect(errorDetail.getByTestId('alert-error')).toHaveAttribute('data-code', 'ledger.reconcile_source_unavailable');
    await expect(errorDetail.getByTestId('alert-error')).toHaveAttribute('data-phase', 'outside');
    await expect(errorDetail.getByTestId('alert-resolve-submit')).toBeDisabled();
    const noAccept = errorDetail.getByTestId('alert-accept');
    await expect(noAccept.getByRole('button', { name: 'Ask a second founder to approve the acceptance' })).toBeDisabled();
    await expect(noAccept).toContainText('There is no discrepancy to fix or accept');

    // The ledger's own run-failed event, delivered twice: svc-ops, attached to the bus, stores it once.
    const eventKey = `ledger:reconciliation-run-failed:local-test-${tag}`;
    const delivered = deliverRunFailedTwice(eventKey);
    expect(delivered.seqs, 'the stream kept both deliveries').toHaveLength(2);
    expect(delivered.duplicate, 'neither delivery was dropped by the stream as a duplicate').toBe(false);
    // svc-ops' durable consumer acknowledged both: the second delivery was read and handled, not left in flight.
    expect(delivered.ackPending, JSON.stringify(delivered)).toBe(0);
    expect(delivered.ackFloor, JSON.stringify(delivered)).toBeGreaterThanOrEqual(Math.max(...delivered.seqs));
    let incidents;
    await expect
      .poll(
        async () => {
          const room = await openAlerts(a);
          incidents = room.getByTestId('platform-incidents');
          return incidents.locator(`[data-testid="platform-incident"][data-event-key="${eventKey}"]`).count();
        },
        { message: 'svc-ops stores the delivered run-failed event', timeout: 60_000, intervals: [3_000] },
      )
      .toBe(1);
    await expect(incidents).toHaveAttribute('data-bus', 'attached');
    // Both deliveries were handled, and the room shows one incident: the second was applied as the same incident.
    const later = (await openAlerts(a)).locator(`[data-testid="platform-incident"][data-event-key="${eventKey}"]`);
    await expect(later).toHaveCount(1);
    await expect(later).toHaveAttribute('data-error-code', 'ledger.reconcile_source_unavailable');
    await expect(later).toHaveAttribute('data-phase', 'snapshot');
    await stepPicture(a);
  } finally {
    // Retire the TEST control, so scheduled runs do not keep failing on it.
    if (errorId) await lifecycle(errorId, 'retire', 'Retired').catch(() => undefined);
  }
});
