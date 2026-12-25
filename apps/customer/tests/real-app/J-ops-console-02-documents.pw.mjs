// World: none
import { expect, test } from './journey.mjs';
import { deflateSync } from 'node:zlib';
import { ADMIN, founderSignIn } from './admin.mjs';
import { unconfirmedAccount } from './p2p.mjs';
import { api } from './stack.mjs';

// J-ops-console-02 #5: a founder opens one customer's documents list and sees each document with its status, then opens one
// in the viewer. A fresh TEST customer asks for full verification; the stack's two TEST operators store two TEST documents in
// identity's vault for them and attach the image to that pending verification. Identity serves a document's contents only
// with a second founder's approval, so founder A asks, founder B approves the same document, and A's run shows it, once.

/** A small LABELLED TEST image (an orange square), made here so no real document is ever used. */
function testPng(size = 24) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, body) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(body.length);
    const typed = Buffer.concat([Buffer.from(type, 'ascii'), body]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(typed));
    return Buffer.concat([len, typed, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8-bit RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: size }, () => [0xf2, 0x8c, 0x28]).flat())]);
  const pixels = deflateSync(Buffer.concat(Array.from({ length: size }, () => row)));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('tEXt', Buffer.from('Comment\0LOCAL TEST document, not a real person', 'latin1')),
    chunk('IDAT', pixels),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const TEST_PDF = Buffer.from('%PDF-1.4\n% LOCAL TEST document, not a real person\n%%EOF\n', 'latin1');

test('J-ops-console-02 #5 the documents list shows each document with its status, and the viewer opens with a second founder', async ({
  browser,
}) => {
  test.setTimeout(420_000);
  // A TEST customer with a pending full verification, and two TEST documents: the image attached to that verification, the PDF not.
  const who = await unconfirmedAccount('jdoc');
  const customer = await api(who);
  const submitted = await customer.post('/api/identity/trpc/kyc.submit', { tier: 'full', jurisdiction: 'DE' });
  const record = submitted.body?.result?.data;
  expect(record?.status, JSON.stringify(submitted.body).slice(0, 300)).toBe('pending');
  const gates = await import('../../../../tooling/scripts/local-test-gates.mjs');
  const ctx = await gates.makeContext({ log: () => {}, shareSessions: true });
  const image = await gates.storeTestKycDocument(ctx, { userId: record.userId, contentType: 'image/png', bytes: testPng() });
  const pdf = await gates.storeTestKycDocument(ctx, { userId: record.userId, contentType: 'application/pdf', bytes: TEST_PDF });
  await gates.bindTestKycDocument(ctx, { recordId: record.id, documentId: image.id });

  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  try {
    await Promise.all([founderSignIn(a, 'a'), founderSignIn(b, 'b')]);
    // Founder A opens the customer's documents: each document with its status.
    await a.goto(`${ADMIN}/accounts/${record.userId}`, { waitUntil: 'load' });
    await a.getByTestId('customer-tab-documents').click();
    const list = a.getByTestId('read-identity.documents');
    await expect(list.getByRole('table')).toBeVisible({ timeout: 60_000 });
    await expect(list.locator('tbody tr')).toHaveCount(2);
    const rows = list.locator('tbody > tr');
    // Newest first: the PDF, then the image. Each row's own Status cell holds that document's status: the image's
    // verification is pending, and the PDF is attached to none.
    // Read as written (textContent): the headers are drawn in capitals by the page's style only.
    const headers = (await list.locator('thead th').allTextContents()).map((h) => h.trim());
    const typeAt = headers.indexOf('Type');
    const statusAt = headers.indexOf('Status');
    expect(typeAt, `a Type column among ${headers.join(', ')}`).toBeGreaterThanOrEqual(0);
    expect(statusAt, `a Status column among ${headers.join(', ')}`).toBeGreaterThanOrEqual(0);
    const cell = (row, at) => rows.nth(row).locator(':scope > td').nth(at);
    await expect(cell(0, typeAt)).toHaveText('application/planted-fault-proof');
    await expect(cell(0, statusAt)).toHaveText('Not attached to a verification');
    await expect(cell(1, typeAt)).toHaveText('image/png');
    await expect(cell(1, statusAt)).toHaveText('pending');
    await expect(a.getByTestId('unwired-documents.decisions')).toContainText('no source');

    // A opens the image's row and asks to open it.
    await rows.nth(1).getByRole('button', { name: 'Open' }).click();
    const detail = list.getByTestId('row-detail');
    await expect(detail).toContainText(image.id);
    await expect(detail).toContainText(record.id);
    const phrase = `OPEN DOCUMENT ${image.id.slice(0, 8)}`;
    const deskA = detail.getByTestId('control-desk');
    await deskA.getByLabel(/to confirm$/).fill(phrase);
    await deskA.getByRole('button', { name: 'Ask a second founder to approve opening it' }).click();
    await expect(deskA.getByTestId('packet-made')).toBeVisible({ timeout: 60_000 });
    const packet = (await deskA.getByLabel('Request packet').inputValue()).trim();
    // A cannot approve their own request.
    await expect(deskA.getByRole('button', { name: 'Approve this request' })).toBeDisabled();

    // Founder B approves that exact document on their own console.
    await b.goto(`${ADMIN}/accounts/${record.userId}?tab=documents`, { waitUntil: 'load' });
    const listB = b.getByTestId('read-identity.documents');
    await listB.locator('tbody > tr').nth(1).getByRole('button', { name: 'Open' }).click();
    const deskB = listB.getByTestId('row-detail').getByTestId('control-desk');
    await deskB.getByLabel('Request packet').fill(packet);
    await expect(deskB.getByTestId('packet-summary')).toContainText(`Open KYC document ${image.id}`);
    await deskB.getByLabel(/to approve or run it$/).fill(phrase);
    await deskB.getByRole('button', { name: 'Approve this request' }).click();
    await expect(deskB.getByTestId('step-reply')).toContainText('Approved.', { timeout: 60_000 });
    // The approver cannot open it: the document opens only for the founder who asked.
    await expect(deskB.getByRole('button', { name: 'Run the approved request' })).toBeDisabled();
    await expect(deskB).toContainText('Only the founder who asked to open this document can open it.');

    // A runs it: the viewer opens with the image identity decrypted, on A's page only.
    await deskA.getByLabel(/to approve or run it$/).fill(phrase);
    await deskA.getByRole('button', { name: 'Run the approved request' }).click();
    const viewer = deskA.getByTestId('kyc-document-viewer');
    await expect(viewer).toBeVisible({ timeout: 60_000 });
    await expect(viewer).toHaveAttribute('data-document', image.id);
    await expect(viewer).toContainText('image/png');
    const drawn = viewer.getByTestId('kyc-document-image');
    await expect(drawn).toBeVisible();
    expect(await drawn.evaluate((img) => [img.complete, img.naturalWidth, img.naturalHeight])).toEqual([true, 24, 24]);
    await expect(b.getByTestId('kyc-document-viewer')).toHaveCount(0);

    // Closing the viewer drops the contents from the page; the approval was spent on that read, so running it again refuses.
    await viewer.getByRole('button', { name: 'Close the document' }).click();
    await expect(deskA.getByTestId('step-reply')).toContainText('Document closed. Its contents are no longer on this page');
    await expect(deskA.getByTestId('kyc-document-image')).toHaveCount(0);
    await deskA.getByLabel(/to approve or run it$/).fill(phrase);
    await deskA.getByRole('button', { name: 'Run the approved request' }).click();
    await expect(deskA.getByTestId('step-reply')).toHaveAttribute('data-tone', /danger|warn/, { timeout: 60_000 });
    await expect(deskA.getByTestId('kyc-document-viewer')).toHaveCount(0);
    expect(pdf.contentType).toBe('application/pdf');

    // The KYC case this image is attached to exists: the service's own lookup of this person's cases (the KYC case history,
    // newest first, by user id) names it, so the check never depends on the pending queue's loaded window.
    await a.goto(`${ADMIN}/tools`, { waitUntil: 'load' });
    await a.getByRole('button', { name: /^KYC case history/ }).click();
    await a.locator('#tool-field-userId').fill(record.userId);
    await a.locator('#tool-field-limit').fill('20');
    await a.getByRole('button', { name: 'Run query' }).click();
    const kycCase = a.getByTestId('delivery-receipt');
    await expect(kycCase, 'the KYC case history answers for this person').toContainText(record.id, { timeout: 60_000 });
    // The KYC case's detail opens its attached document in the same viewer. A opens the case from the documents tab: the
    // case page lists only the documents attached to its verification (the image, not the PDF), and opening one takes a new
    // second-founder approval, since the first was spent.
    await a.goto(`${ADMIN}/accounts/${record.userId}?tab=documents`, { waitUntil: 'load' });
    const links = a.getByTestId('kyc-case-links').getByRole('link');
    await expect(links).toHaveCount(1, { timeout: 60_000 });
    await links.first().click();
    await a.waitForURL((url) => url.pathname.startsWith(`/accounts/${record.userId}/kyc/`), { timeout: 60_000 });
    const casePage = a.getByTestId('kyc-case-detail');
    await expect(casePage.getByTestId('read-identity.kyc-case').locator('tbody > tr')).toHaveCount(1, { timeout: 60_000 });
    await expect(casePage.getByTestId('read-identity.kyc-case').locator('tbody > tr').first()).toContainText('submitted');
    const caseDocs = casePage.getByTestId('kyc-case-documents').getByTestId('read-identity.documents');
    await expect(caseDocs.locator('tbody > tr')).toHaveCount(1, { timeout: 60_000 });
    await expect(caseDocs.locator('tbody > tr').first()).toContainText('image/png');
    await caseDocs.locator('tbody > tr').first().getByRole('button', { name: 'Open', exact: true }).click();
    const caseDetail = caseDocs.getByTestId('row-detail');
    await expect(caseDetail).toContainText(image.id);
    await expect(caseDetail).toContainText(record.id);
    const caseDeskA = caseDetail.getByTestId('control-desk');
    await caseDeskA.getByLabel(/to confirm$/).fill(phrase);
    await caseDeskA.getByRole('button', { name: 'Ask a second founder to approve opening it', exact: true }).click();
    await expect(caseDeskA.getByTestId('packet-made')).toBeVisible({ timeout: 60_000 });
    const casePacket = (await caseDeskA.getByLabel('Request packet', { exact: true }).inputValue()).trim();
    await b.goto(a.url(), { waitUntil: 'load' });
    const caseDocsB = b.getByTestId('kyc-case-documents').getByTestId('read-identity.documents');
    await caseDocsB.locator('tbody > tr').first().getByRole('button', { name: 'Open', exact: true }).click();
    const caseDeskB = caseDocsB.getByTestId('row-detail').getByTestId('control-desk');
    await caseDeskB.getByLabel('Request packet', { exact: true }).fill(casePacket);
    await expect(caseDeskB.getByTestId('packet-summary')).toContainText(`Open KYC document ${image.id}`);
    await caseDeskB.getByLabel(/to approve or run it$/).fill(phrase);
    await caseDeskB.getByRole('button', { name: 'Approve this request', exact: true }).click();
    await expect(caseDeskB.getByTestId('step-reply')).toContainText('Approved.', { timeout: 60_000 });
    await caseDeskA.getByLabel(/to approve or run it$/).fill(phrase);
    await caseDeskA.getByRole('button', { name: 'Run the approved request', exact: true }).click();
    const caseViewer = caseDeskA.getByTestId('kyc-document-viewer');
    await expect(caseViewer).toBeVisible({ timeout: 60_000 });
    await expect(caseViewer).toHaveAttribute('data-document', image.id);
    const caseDrawn = caseViewer.getByTestId('kyc-document-image');
    await expect(caseDrawn).toBeVisible();
    expect(await caseDrawn.evaluate((img) => [img.complete, img.naturalWidth, img.naturalHeight])).toEqual([true, 24, 24]);
    await caseViewer.getByRole('button', { name: 'Close the document', exact: true }).click();
    await expect(caseDeskA.getByTestId('kyc-document-image')).toHaveCount(0);
  } finally {
    await a.context().close();
    await b.context().close();
  }
});
