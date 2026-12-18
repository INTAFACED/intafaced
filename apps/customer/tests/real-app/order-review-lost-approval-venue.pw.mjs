// World: book, restart
import { randomBytes } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { signUp, verify } from './desk.mjs';
import { testWalletKey } from './test-wallet.mjs';
import { continueInWallet, openVenueDesk, sameDecimal, testDeposit, testVenue, venueForThisFile, venueRecord } from './venue.mjs';
import { moreOrderOptions } from './ticket-more.mjs';

// intafaced#13526, from the beta walk of 5 Dec 2026: a new trader's first order needs our builder fee approved, and the
// venue's answer to that signed approval is lost before the venue applies it (the TEST venue's `dropAnswers` switch on
// this person's account only). Pressing Approve again sends the same signed approval, with no new wallet prompt, and the
// order is placed from the same review, never closed and reopened. Every figure is TEST. The door is on for this file only.
const DESK = '/trade/futures';
const SYMBOL = 'BTC-PERP';
/** A market long of TEST 0.1 BTC, at most TEST 60100 (the TEST ladder's asks start at 60010). */
const OPEN = { size: '0.1', worst: '60100' };
const APPROVE = 'Approve our builder fee in your wallet';
const LOST =
  'Not known: the venue gave no definite answer to the builder fee approval. Its approval record is read again until it shows; press Approve to send the same signed approval again, with nothing new to sign. Your order is not sent.';

venueForThisFile(test);

const line = (sheet, name) => sheet.locator(`[data-line="${name}"]`);

test('after a lost answer to the builder fee approval, Approve sends the same signed approval and the first order is placed from the same review', async ({
  page,
}) => {
  test.setTimeout(300_000);
  const account = await signUp(page, 'lostappr');
  await verify(page, account);
  const wallet = await openVenueDesk(page, account, DESK, testWalletKey());
  const owner = wallet.address;
  expect(await testDeposit(owner, 'USDC', '1000', `84532:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);

  // The contract's leverage is signed on the venue before the first order.
  const margin = page.getByTestId('venue-margin');
  await margin.locator('[data-mode="isolated"] input').check();
  await margin.getByRole('textbox', { name: /^Leverage \(times\)/ }).fill('10');
  await margin.getByRole('button', { name: /^Sign this leverage setting/ }).click();
  await continueInWallet(page);
  await expect(margin.getByTestId('venue-leverage-current')).toHaveText('Set on the venue: 10x, Isolated', { timeout: 15_000 });

  const ticket = page.getByTestId('venue-ticket');
  await ticket.getByRole('button', { name: 'Long', exact: true }).click();
  await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
  await ticket.getByRole('option', { name: 'Market', exact: true }).click();
  await ticket.getByRole('textbox', { name: /^Size \(BTC\)/ }).fill(OPEN.size);
  await ticket.getByRole('textbox', { name: /^Worst price \(slippage limit\)/ }).fill(OPEN.worst);
  await moreOrderOptions(ticket);
  await ticket.getByRole('combobox', { name: /^Margin asset/ }).selectOption('USDC');
  await ticket.getByRole('button', { name: /^Review long/ }).click();
  const sheet = page.getByTestId('venue-review');
  await expect(sheet).toBeVisible();
  const openLong = sheet.getByRole('button', { name: 'Open long', exact: true });

  const submits = [];
  page.on('request', (r) => r.method() === 'POST' && r.url().endsWith('/api/v1/venue/submit') && submits.push(r.postDataJSON()));
  // The next submit on this person's account never reaches the venue and has no answer.
  expect((await testVenue('/test/account-switches', { owner, dropAnswers: 1 })).status).toBe(200);
  const before = wallet.requests.length;
  await sheet.getByRole('button', { name: APPROVE, exact: true }).click();
  await continueInWallet(page);
  await expect(sheet.getByTestId('venue-outcome').first()).toHaveText(LOST, { timeout: 20_000 });
  expect(wallet.requests).toHaveLength(before + 1);
  // The venue holds no approval, and no order was sent.
  await expect(line(sheet, 'builder-approval')).not.toHaveText('Signed, up to 0.5 bps');
  expect(submits).toHaveLength(1);
  expect((await venueRecord(owner, '/positions')).value.filter((p) => p.symbol === SYMBOL)).toHaveLength(0);

  // Approve again: the same key and the same signed bytes, and the wallet is asked for nothing.
  await sheet.getByRole('button', { name: APPROVE, exact: true }).click();
  await expect(line(sheet, 'builder-approval')).toHaveText('Signed, up to 0.5 bps', { timeout: 20_000 });
  expect(submits).toHaveLength(2);
  expect(submits[1].actionKey).toBe(submits[0].actionKey);
  expect(submits[1].signature).toEqual(submits[0].signature);
  expect(wallet.requests).toHaveLength(before + 1);

  // The first order goes from this same review.
  await expect(openLong).toBeEnabled({ timeout: 20_000 });
  await openLong.click();
  await continueInWallet(page);
  await expect(async () => {
    const positions = (await venueRecord(owner, '/positions')).value.filter((p) => p.symbol === SYMBOL);
    expect(positions).toHaveLength(1);
    expect(positions[0]).toMatchObject({ side: 'long', marginMode: 'isolated', leverageBps: 100000 });
    expect(sameDecimal(positions[0].size, OPEN.size)).toBe(true);
  }).toPass({ timeout: 20_000 });
  expect(submits).toHaveLength(3);
});
