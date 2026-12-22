import { expect } from '@playwright/test';

const ROW_BORDERS = '[role="separator"][aria-orientation="horizontal"][aria-valuenow]';

/** The border a person drags up to make the panel `line` scrolls in taller: the row border nearest above it, whatever the layout calls it. */
async function borderAbove(page, line) {
  const index = await line.evaluate((el, borders) => {
    let box = el.parentElement;
    while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    if (!box) return -1;
    const panel = box.getBoundingClientRect();
    const all = [...document.querySelectorAll(borders)].map((border) => border.getBoundingClientRect());
    const above = all.filter((b) => b.top <= panel.top && b.left < panel.right && b.right > panel.left);
    return all.indexOf(above.sort((a, b) => b.top - a.top)[0]);
  }, ROW_BORDERS);
  expect(index, 'a row border above the panel with the closed position').toBeGreaterThanOrEqual(0);
  return page.locator(ROW_BORDERS).nth(index);
}

/** Whether `line` is drawn whole: inside the panel it scrolls in, and inside the window. */
const whole = (line) =>
  line.evaluate((el) => {
    let box = el.parentElement;
    while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    const r = el.getBoundingClientRect();
    const edge = box ? box.getBoundingClientRect() : { top: 0, bottom: innerHeight };
    return r.top >= edge.top - 0.5 && r.bottom <= edge.bottom + 0.5 && r.bottom <= innerHeight + 0.5;
  });

/**
 * A closed position and every fill that closed it, brought into view together in the desk's Positions panel
 * (J-derivatives-01 #10): the History headings on top where the panel is tall enough for them too, else the closed row.
 *
 * How many parts a close fills in is the venue's to choose, and the panel at its preset height shows only a few closing
 * fills. When they don't fit, the panel is made taller the way a person does it, with its own border, one grid step
 * per arrow key, until they do or the border moves no further. Fails when any of them is still cut.
 */
export async function closedWholeInPanel(page, closed, closing) {
  const lines = [closed, ...closing.map((c) => c.line)];
  const inView = async () => {
    const all = async () => (await Promise.all(lines.map(whole))).every(Boolean);
    await page.getByTestId('venue-history').evaluate((history) => history.scrollIntoView({ block: 'start' }));
    if (await all()) return true;
    await closed.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    return all();
  };
  let border;
  while (!(await inView())) {
    border ??= await borderAbove(page, closed);
    const at = await border.getAttribute('aria-valuenow', { timeout: 5_000 });
    await border.press('ArrowUp');
    const moved = await expect(border)
      .not.toHaveAttribute('aria-valuenow', at, { timeout: 2_000 })
      .then(() => true)
      .catch(() => false);
    if (!moved) break;
  }
  await expect.poll(() => whole(closed), { message: 'the closed position whole in the panel' }).toBe(true);
  for (const { fillId, line } of closing)
    await expect.poll(() => whole(line), { message: `closing fill ${fillId} whole in the panel` }).toBe(true);
}
