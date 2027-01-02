import { expect } from './journey.mjs';
import { toUnits } from './stack.mjs';
import { sameDecimal } from './venue.mjs';
import { lateAnswer } from './hl-late-answer.mjs';
import { acceptWider, accountShown, allowStops, answer, numbersIn, positionsShown, review, send, sidesShown } from './next-front.mjs';

/** The review names these figures, and nothing leaves the browser before Send. Then it is sent, with an impatient second press. */
export async function reviewedAndSent(page, one, figures, { wider = false } = {}) {
  await allowStops(one);
  const sent = [];
  const watch = (request) => new URL(request.url()).pathname === '/api/v1/venue/submit' && sent.push(request.url());
  page.on('request', watch);
  const { sends, words } = await review({ ...one, patient: true });
  page.off('request', watch);
  expect(sends, `reviewed: ${words}`).toBe(true);
  const named = numbersIn(words);
  for (const figure of figures)
    expect(
      named.some((said) => sameDecimal(said, figure)),
      `the review names ${figure}: ${words}`,
    ).toBe(true);
  expect(sent, 'a review sends nothing').toEqual([]);
  if (wider) await acceptWider(page);
  await send(one);
  const first = await answer(one);
  const { result, words: said } = first.result === 'unanswered' ? await foundOut(page, first) : first;
  expect(result, said).toBe('accepted');
}

/** "We are asking the exchange": the same window says by itself what became of the order. It stays unanswered when that takes longer than this. */
async function foundOut(page, unanswered) {
  const since = Date.now();
  let found = null;
  const look = async () => {
    const [seen] = await page
      .locator('dialog.review')
      .evaluateAll((all) => all.map((one) => ({ name: one.ariaLabel, words: one.innerText })));
    const result = seen ? lateAnswer(seen.name, seen.words) : null;
    found = result ? { result, words: seen.words } : null;
    return result;
  };
  await expect
    .poll(look, { timeout: 90_000 })
    .not.toBeNull()
    .catch(() => null);
  if (!found) return unanswered;
  console.log(`the exchange showed this order ${Math.round((Date.now() - since) / 1000)}s late: ${found.words.replace(/\s+/g, ' ')}`);
  return found;
}

/**
 * With nothing open the figures stand still, so the page and the exchange are the same to the last digit. An account that keeps its
 * dollars for coins apart shows them beside the futures, and the figure on top is both of them with the coins.
 */
export async function honestAccount(page, owner, exchange) {
  const off = async () => {
    const [top, sides, account] = await Promise.all([accountShown(page), sidesShown(page), exchange.account(owner)]);
    const apart = sides.futures !== null;
    const shown = apart ? { ...top, equity: sides.futures, dollars: sides.dollars } : top;
    const held = apart ? { ...account, dollars: (await exchange.coins(owner, 'PURR')).dollars } : account;
    return Object.entries(held).flatMap(([name, value]) =>
      shown[name] !== null && sameDecimal(shown[name], value) ? [] : [`${name} ${shown[name]}, at the exchange ${value}`],
    );
  };
  await expect.poll(off, { timeout: 90_000, message: 'the account on the page is the one at the exchange' }).toEqual([]);
}

/** All of it is closed: the account changed by what its fills made and cost, to the last digit, and the page says the same. */
export async function madeAndCost(page, owner, { before, began, exchange }) {
  await expect.poll(() => positionsShown(page), { timeout: 90_000 }).toBe('none');
  const made = await exchange.made(owner, began);
  const after = await exchange.account(owner);
  expect(toUnits(after.equity) - toUnits(before.equity), 'the account changed by what its fills made and cost').toBe(made);
  await honestAccount(page, owner, exchange);
}
