import { expect } from './journey.mjs';
import { ADMIN } from './admin.mjs';

// The founder console's reversal desk (OPS-ledger-desk-02) on /ledger?txId=<id>, as two founders drive it: the founder who
// holds the console's treasury credential (the stack's founder a) asks and runs, a different founder approves. Shared by
// J-ops-console-05, which proves the reversal itself, and J-ops-console-07 #9, which links a corrective reversal to an alert.

/** The console's ledger lookup opened on one transaction id; returns the transaction's view once the ledger answered it. */
export async function openTx(page, txId) {
  await page.goto(`${ADMIN}/ledger?txId=${encodeURIComponent(txId)}`, { waitUntil: 'load' });
  const view = page.getByTestId('ledger-lookup').getByTestId('ledger-lookup-transaction');
  await expect(view.getByTestId('ledger-lookup-tx-id')).toHaveText(txId.toLowerCase(), { timeout: 60_000 });
  return view;
}

/** One reversal request's row on a transaction's reversal desk. */
const requestRow = (desk, requestNo) => desk.locator(`[data-testid="reversal-request"][data-request-no="${requestNo}"]`);

/** The phrase the console asks for to propose, approve or run reversal request `requestNo`. */
const reversePhrase = (requestNo) => `REVERSE REQUEST ${requestNo}`;

/**
 * Presses Reverse on `txId` with a reason and a case reference, on the founder's own console. Returns the desk and the
 * request number svc-ops answered with, once the desk says the request is stored.
 */
async function askReversal(page, txId, { reason, caseRef }) {
  const desk = (await openTx(page, txId)).getByTestId('tx-reversal');
  const form = desk.getByTestId('tx-reverse');
  await form.getByLabel(/^Reason \(12 to 500/).fill(reason);
  await form.getByLabel('Case reference', { exact: true }).fill(caseRef);
  await form.getByTestId('tx-reverse-submit').click();
  const asked = desk.getByTestId('reversal-asked');
  await expect(asked).toBeVisible({ timeout: 30_000 });
  return { desk, requestNo: await asked.getAttribute('data-request-no') };
}

/** The requester asks a different founder to approve request `requestNo` from its row; returns the packet to send them. */
async function proposeReversal(desk, requestNo) {
  const row = requestRow(desk, requestNo);
  await row.getByLabel(/to confirm$/).fill(reversePhrase(requestNo));
  await row.getByRole('button', { name: 'Ask a second founder to approve the reversal', exact: true }).click();
  await expect(row.getByTestId('packet-made')).toBeVisible({ timeout: 60_000 });
  return (await row.getByLabel('Request packet', { exact: true }).inputValue()).trim();
}

/** A different founder pastes the packet on their own console's view of the original and approves it. */
async function approveReversal(page, txId, requestNo, packetText) {
  const row = requestRow((await openTx(page, txId)).getByTestId('tx-reversal'), requestNo);
  await row.getByLabel('Request packet', { exact: true }).fill(packetText);
  await expect(row.getByTestId('packet-summary')).toContainText(`Reverse ledger transaction ${txId.toLowerCase()}`);
  await row.getByLabel(/to approve or run it$/).fill(reversePhrase(requestNo));
  await row.getByRole('button', { name: 'Approve this request', exact: true }).click();
  await expect(row.getByTestId('step-reply')).toContainText('Approved.', { timeout: 30_000 });
}

/**
 * The requester runs the approved packet from the request's row on a fresh view of the original, and waits until the row,
 * read again from svc-ops, says the ledger posted it. Returns the reversing transaction id the row names.
 */
async function runReversal(page, txId, requestNo, packetText) {
  const row = requestRow((await openTx(page, txId)).getByTestId('tx-reversal'), requestNo);
  await row.getByLabel('Request packet', { exact: true }).fill(packetText);
  await row.getByLabel(/to approve or run it$/).fill(reversePhrase(requestNo));
  await row.getByRole('button', { name: 'Run the approved request', exact: true }).click();
  await expect(row, `reversal request ${requestNo} is posted, as svc-ops stores it`).toHaveAttribute('data-state', 'posted', {
    timeout: 60_000,
  });
  const reversing = await row.getByTestId('reversal-reversing-tx').getAttribute('data-tx-id');
  expect(reversing, 'the posted request names its reversing transaction').toMatch(/^[0-9a-f-]{36}$/);
  return reversing;
}

/** The whole desk: `asker` (the treasury holder) asks and runs, `approver` approves. Returns the reversing transaction id. */
export async function reverseWithTwoFounders(asker, approver, txId, ask) {
  const { desk, requestNo } = await askReversal(asker, txId, ask);
  const packetText = await proposeReversal(desk, requestNo);
  await approveReversal(approver, txId, requestNo, packetText);
  return runReversal(asker, txId, requestNo, packetText);
}
