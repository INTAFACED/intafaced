import { expect } from './journey.mjs';
import { nextCode } from './identity-factors.mjs';
import { expectFront } from './next-front.mjs';
import { totp } from './person-door.mjs';
import { fromUnits, toUnits } from './stack.mjs';
import { sameDecimal, testVenue } from './venue.mjs';

// How dollars leave trading on Hyperliquid's own test network, for each walk that takes some out (next-hl-money-venue.pw.mjs and
// next-hl-deposit-venue.pw.mjs). `run` keeps the person and their authenticator. `exchange` and `chain` answer past our own services.
const CENT = toUnits('0.01');
/** As the page writes it, never more than it is: "$1.29". */
export function dollarsAndCents(units) {
  const [whole, cents = ''] = fromUnits((units / CENT) * CENT).split('.');
  return `$${whole}.${cents.padEnd(2, '0')}`;
}

export function moneyOut({ run, exchange, chain }) {
  /** The next code of the person's authenticator: the server takes each one only once. */
  async function nextOfTheirs() {
    const { codes } = run.read();
    const { code, step } = await nextCode(totp, codes.secret, codes.step);
    run.write({ codes: { ...codes, step } });
    return code;
  }

  /**
   * Holds the button, gives the authenticator's code, and sees at the exchange that `amount` left trading, once. The answer: what was
   * signed and for whom, and the nonce by which the exchange lists it.
   */
  async function leavesTrading(page, { owner, hold, amount }) {
    const inTrading = await exchange.dollars(owner);
    // The first question is answered with "the code first", so only an answer that carries the withdrawal counts.
    const prepared = [];
    page.on('response', (one) => {
      if (new URL(one.url()).pathname !== '/api/v1/venue/prepare' || one.request().method() !== 'POST' || !one.ok()) return;
      if (one.request().postDataJSON().intent?.kind === 'withdraw') prepared.push(one);
    });
    await hold.click({ delay: 1_200 });
    const asks = page.getByRole('textbox', { name: 'The six digits from your authenticator' });
    await expect(asks).toBeVisible({ timeout: 60_000 });
    await asks.fill(await nextOfTheirs());
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();

    await expect.poll(() => prepared.length, { timeout: 60_000, message: 'the withdrawal was prepared, once' }).toBe(1);
    const { nonce } = (await prepared[0].json()).prepared;
    const { amount: signed, destination } = prepared[0].request().postDataJSON().intent;
    const left = async () => sameDecimal((await chain.left(owner, nonce)) ?? '0', signed);
    await expect.poll(left, { timeout: 120_000, intervals: [2_000, 5_000], message: `${signed} left the exchange` }).toBe(true);
    // Beside the amount the exchange takes its own fee. Live it is known only afterwards, so the page keeps up to a cent aside for it.
    const gone = exchange.live ? fromUnits(toUnits(signed) + toUnits(await chain.feeOf(owner, nonce))) : amount;
    expect(toUnits(gone), 'never more than was typed').toBeLessThanOrEqual(toUnits(amount));
    expect(toUnits(amount) - toUnits(gone), 'and less than a cent under it').toBeLessThan(CENT);
    const less = async () => fromUnits(toUnits(inTrading) - toUnits(await exchange.dollars(owner)));
    await expect.poll(less, { timeout: 60_000, message: 'trading holds that much less, once and with every cost' }).toBe(gone);
    if (!exchange.live) expect((await testVenue('/test/settle-withdrawals', {})).body.settled).toBeGreaterThan(0);
    return { nonce, signed, destination };
  }

  /** The receipt says that it arrived, and how much to the cent. `holds`: what the wallet it went to has, by its own chain. */
  async function arrives(page, { heading, holds, before, signed }) {
    const arrived = async () => toUnits(await holds()) - toUnits(before);
    await expect
      .poll(async () => (await arrived()) > 0n, { timeout: 300_000, intervals: [5_000], message: 'the withdrawal is in the wallet' })
      .toBe(true);
    const got = await arrived();
    expect(got, 'no more arrived than left').toBeLessThanOrEqual(toUnits(signed));
    const receipt = page.getByRole('region', { name: 'Move, send, add' });
    await expect(receipt.getByRole('heading', { name: heading, exact: true })).toBeVisible({ timeout: 120_000 });
    const says = receipt.getByText('Arrived', { exact: true }).locator('..').locator('b, strong').first();
    await expect(says).toHaveText(dollarsAndCents(got));
  }

  /** Dollars from trading to the wallet this person signs with. */
  async function toTheirWallet(page, owner, amount) {
    const before = await chain.inWallet(owner);
    await page.goto('/money');
    await expectFront(page, 'next');
    await chooseWay(page, 'Trading', 'Your wallet');
    await page
      .getByRole('region', { name: 'Move, send, add', exact: true })
      .getByRole('textbox', { name: /^Amount/ })
      .fill(amount);
    await page.getByRole('button', { name: /^Review\b/ }).click();
    await expect(page.getByRole('heading', { name: 'Withdraw to your wallet' })).toBeVisible();
    for (const risk of await page.getByRole('checkbox').all()) await risk.check();
    const hold = page.getByRole('button', { name: `Hold to withdraw ${dollarsAndCents(toUnits(amount))}` });
    await expect(hold).toBeEnabled();
    const { nonce, signed } = await leavesTrading(page, { owner, hold, amount });
    await arrives(page, { heading: 'Arrived in your wallet', holds: () => chain.inWallet(owner, nonce), before, signed });
  }

  return { leavesTrading, arrives, toTheirWallet };
}

/** Says from where to where the money moves. With nothing in the wallet yet the page turns to "Add money" once it knows that, so it is chosen until it stays. */
export async function chooseWay(page, start, end) {
  const place = (side, name) => page.getByRole('radiogroup', { name: side, exact: true }).getByRole('radio', { name, exact: true });
  const from = place('From', start);
  await expect(async () => {
    await page.getByRole('tab', { name: /^(Move|Withdraw)$/ }).click({ timeout: 10_000 });
    await from.click({ timeout: 5_000 });
    await expect(from).toBeChecked({ timeout: 3_000 });
  }, `the money can be moved from ${start}`).toPass({ timeout: 90_000 });
  await place('To', end).click({ timeout: 60_000 });
}
