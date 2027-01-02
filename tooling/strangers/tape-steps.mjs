// One step of a recorded newcomer, on a real page.
//
// It presses and types only by name. A name that isn't on the screen stops the newcomer at that step, with the names
// that are there: a recording that went on by the place on the screen, or typed into a menu, once blamed the app five
// steps later. Two kinds of stop, never mixed up: `recording` (the app's words or steps moved on) and `app` (it
// complained, failed, or took nothing).
import { computeRelativePrice, readVisibleMarkPrice } from './mark-price.mjs';
import { holdStepMs, waitStepMs } from './walk-clock.mjs';

const waitMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Why a newcomer can't go on. `blames`: 'recording' or 'app'. */
export class StepStopped extends Error {
  constructor(blames, message) {
    super(message);
    this.name = 'StepStopped';
    this.blames = blames;
  }
}

const BUSY = /Reading your account|Checking your account|Waiting for your wallet|Allowing (trading|stops)…|Agreeing to the fee…/i;

/** The first name a moment ago may still be on its way; a name that only begins or contains it counts after this long. */
const EXACT_FIRST_MS = 1_500;

const quoted = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Long enough for a busy machine to answer about something that is there, too short to wait for something that went away. */
const ASK = { timeout: 2_000 };

/** Somebody can type here: never a button that only has the role of a menu, never a tick box, never a locked field. */
const takesText = (loc) =>
  loc
    .evaluate(
      (el) => {
        if (el.isContentEditable) return true;
        if (el.disabled || el.readOnly) return false;
        if (el.tagName === 'TEXTAREA') return true;
        return el.tagName === 'INPUT' && !/^(button|checkbox|color|file|hidden|image|radio|range|reset|submit)$/.test(el.type);
      },
      null,
      ASK,
    )
    .catch(() => false);

/** The sheet or dialog on top first, then the page. `within` names one dialog or part of the page and nothing else. */
async function scopesOf(page, within) {
  const scopes = [];
  const selectors = within
    ? ['dialog', 'region', 'form', 'group', 'article'].map((role) => page.getByRole(role, { name: within, exact: true }))
    : ['.palette.open', '.door', '[role="dialog"]', '.glass .stage.sheet'].map((css) => page.locator(css));
  for (const found of selectors) {
    const n = await found.count().catch(() => 0);
    for (let i = n - 1; i >= 0; i -= 1) {
      if (
        await found
          .nth(i)
          .isVisible()
          .catch(() => false)
      )
        scopes.push(found.nth(i));
    }
  }
  if (!within) scopes.push(page);
  return scopes;
}

/**
 * The thing itself and not a way to look for it again: a button that wakes may change its name ("Confirm" becomes
 * "Confirm Enter"), and whoever waits for the old name then waits for nothing.
 */
async function firstVisible(scopes, candidatesFor, index, fits = async () => true) {
  for (const root of scopes) {
    for (const loc of candidatesFor(root)) {
      const count = await loc.count().catch(() => 0);
      let seen = 0;
      for (let i = 0; i < Math.min(count, 12); i += 1) {
        const one = loc.nth(i);
        if (!(await one.isVisible().catch(() => false)) || !(await fits(one))) continue;
        if (seen === index) return one.elementHandle(ASK).catch(() => null);
        seen += 1;
      }
    }
  }
  return null;
}

/** A field that takes text, by its name. Null when there is none, whatever else on the screen has a similar name. */
export async function findField(page, name, { index = 0, within = null, loose = true } = {}) {
  const exact = new RegExp(`^\\s*${quoted(name)}\\s*$`, 'i');
  const begins = new RegExp(`^\\s*${quoted(name)}(?![\\p{L}\\p{N}])`, 'iu');
  const candidatesFor = (root) =>
    (loose ? [exact, begins] : [exact]).flatMap((re) => [
      root.getByRole('textbox', { name: re }),
      root.getByRole('searchbox', { name: re }),
      root.getByRole('spinbutton', { name: re }),
      root.getByRole('combobox', { name: re }),
      root.getByPlaceholder(re),
      root.getByLabel(re),
    ]);
  return firstVisible(await scopesOf(page, within), candidatesFor, index, takesText);
}

/** Something to press, by its name. */
export async function findControl(page, name, { index = 0, within = null, loose = true } = {}) {
  const exact = new RegExp(`^${quoted(name)}$`, 'i');
  const part = new RegExp(quoted(name), 'i');
  const roles = ['button', 'tab', 'link', 'radio', 'checkbox', 'option', 'combobox'];
  const candidatesFor = (root) => [
    ...roles.map((role) => root.getByRole(role, { name: exact })),
    root.getByLabel(exact),
    root.getByTitle(exact),
    // "Bitcoin" on a tile with figures beside it comes before "Bitcoin Cash".
    root.locator('button, [role="button"], a, [role="tab"], [role="option"]').filter({ has: root.getByText(exact) }),
    ...(loose
      ? [
          ...roles.slice(0, 3).map((role) => root.getByRole(role, { name: part })),
          root.getByLabel(part),
          root.getByText(exact),
          root.getByText(part),
        ]
      : []),
  ];
  // A dialog or a part of the page has a name too. Pressing "it" would press whatever lies in its middle.
  const pressable = (loc) =>
    loc
      .evaluate((el) => !el.matches('section, form, main, nav, dialog, [role="dialog"], [role="region"], [role="group"]'), null, ASK)
      .catch(() => false);
  return firstVisible(await scopesOf(page, within), candidatesFor, index, pressable);
}

/** The names on the screen now, for whoever repairs the recording. */
export async function namesOnScreen(page, kind) {
  return page
    .evaluate((wanted) => {
      const css = wanted === 'fields' ? 'input, textarea, [contenteditable="true"]' : 'button, a[href], [role="tab"], [role="button"]';
      const tops = [...document.querySelectorAll('.palette.open, .door, [role="dialog"]')].filter((el) => el.getClientRects().length > 0);
      const names = [];
      const top = tops.find((el) => el.matches('.palette')) ?? tops.at(-1);
      const here = [...(top?.querySelectorAll(css) ?? [])];
      for (const el of here.length > 0 ? here : document.querySelectorAll(css)) {
        if (!el.getClientRects().length || el.closest('[inert], [aria-hidden="true"]')) continue;
        if (wanted === 'fields' && /^(button|checkbox|file|hidden|image|radio|range|reset|submit)$/.test(el.type ?? '')) continue;
        const by = (el.getAttribute('aria-labelledby') ?? '')
          .split(/\s+/)
          .map((id) => (id ? (document.getElementById(id)?.textContent ?? '') : ''))
          .join(' ');
        const name =
          el.getAttribute('aria-label') ||
          by.trim() ||
          el.labels?.[0]?.innerText ||
          el.placeholder ||
          (wanted === 'fields' ? '' : el.innerText);
        const short = String(name ?? '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 48);
        if (short && !names.includes(short)) names.push(short);
      }
      return names.slice(0, 14);
    }, kind)
    .catch(() => []);
}

const listed = (names) => (names.length ? names.map((n) => `"${n}"`).join(', ') : 'none');

const isBusy = (page) => page.evaluate((re) => new RegExp(re, 'i').test(document.body?.innerText ?? ''), BUSY.source).catch(() => false);

/** Waits out a load that a person would wait out too. Resolves with how long the app said it was loading. */
export async function waitWhileBusy(page, timeoutMs = 12_000) {
  const from = Date.now();
  let loading = false;
  while (Date.now() < from + timeoutMs && (await isBusy(page))) {
    loading = true;
    await waitMs(200);
  }
  return loading ? Date.now() - from : 0;
}

/**
 * What isn't there after the wait: the app's fault when it says so itself (still loading, an alert, a call that failed),
 * otherwise the recording is out of date.
 */
async function missing(page, what, kind, appTrouble) {
  const alerts = await page
    .evaluate(() =>
      [...document.querySelectorAll('[role="alert"]')]
        .filter((el) => el.getClientRects().length > 0)
        .map((el) => el.innerText.replace(/\s+/g, ' ').trim())
        .filter(Boolean),
    )
    .catch(() => []);
  const trouble = (await isBusy(page))
    ? 'the app is still loading'
    : alerts.length
      ? `the app says "${alerts[0].slice(0, 120)}"`
      : appTrouble();
  const there = [
    ...(kind === 'controls' ? [] : [`the fields here: ${listed(await namesOnScreen(page, 'fields'))}`]),
    ...(kind === 'fields' ? [] : [`what can be pressed here: ${listed(await namesOnScreen(page, 'controls'))}`]),
  ].join('; ');
  return new StepStopped(trouble ? 'app' : 'recording', `${what}; ${trouble ? `${trouble}; ` : ''}${there}`);
}

/** Looks until it is there. A person looks for a few seconds too before they give up. */
async function waitFor(find, timeoutMs) {
  const from = Date.now();
  for (;;) {
    const loc = await find(Date.now() - from >= Math.min(EXACT_FIRST_MS, timeoutMs));
    if (loc) return loc;
    if (Date.now() - from >= timeoutMs) return null;
    await waitMs(150);
  }
}

/** Presses it. False when it was drawn anew meanwhile, so that it has to be looked for again. */
async function press(loc, name, { doubleClick = false, timeoutMs }) {
  try {
    if (doubleClick) await loc.dblclick({ timeout: timeoutMs });
    else await loc.click({ timeout: timeoutMs });
    return true;
  } catch (err) {
    const said = String(err?.message ?? err)
      .split('\n')
      .map((line) => line.replace(/^[\s-]+/, ''))
      .filter(Boolean);
    const why = said.some((line) => /intercepts pointer events/.test(line))
      ? 'something lies over it'
      : said.some((line) => /not enabled/.test(line))
        ? 'it is switched off'
        : [said[0], said.at(-1)].join(' ');
    if (said.some((line) => /not attached|detached/.test(line))) return false;
    throw new StepStopped('app', `"${name}" is there but can't be pressed: ${why}`);
  }
}

/** The field that has the focus, or null when typing would go nowhere. */
async function focused(page) {
  const loc = page.locator('*:focus').last();
  return (await loc.count().catch(() => 0)) > 0 && (await takesText(loc)) ? loc.elementHandle(ASK).catch(() => null) : null;
}

async function typeInto(page, step, text, { timeoutMs, appTrouble, delay }) {
  // It is this very field that is read back, also when its name changes while somebody types.
  const el = await waitFor(
    (loose) => (step.intoText ? findField(page, step.intoText, { index: step.index ?? 0, within: step.within, loose }) : focused(page)),
    timeoutMs,
  );
  if (!el) {
    const what = step.intoText ? `no field "${step.intoText}" that takes text` : 'nothing that takes text has the focus';
    throw await missing(page, `${what}, so nothing was typed`, 'fields', appTrouble);
  }
  if (step.intoText && !(await press(el, step.intoText, { timeoutMs })))
    throw await missing(page, `the field "${step.intoText}" went away before anything was typed`, 'fields', appTrouble);
  if (step.clear) {
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Backspace');
  }
  await page.keyboard.type(text, { delay });
  // A code that is complete sends itself: its field empties while the app looks at it, and then goes away.
  const keeps = () =>
    el
      .evaluate((node) => !node.isConnected || String(node.isContentEditable ? node.textContent : node.value).trim() !== '')
      .catch(() => true);
  if (text.trim() !== '' && !(await waitFor(keeps, Math.min(timeoutMs, 8_000)))) {
    throw new StepStopped('app', `typed into "${step.intoText ?? 'the field with the focus'}", but it is empty afterwards`);
  }
}

/**
 * Does one step. Resolves with a list of findings that don't stop the newcomer (a press by its place on the screen);
 * throws `StepStopped` where they can't go on.
 *
 * `appTrouble()`: what the app itself got wrong since the step before, or null. `credential(which)`: the text for a
 * `type_credential` step, or null when it never came. `mail()`: waits for a code.
 */
export async function runStep(page, step, { locale = 'en-US', timeoutMs = 12_000, appTrouble = () => null, credential, mail } = {}) {
  const byPlace = (x, y) => [`pressed by its place on the screen (${x}, ${y}), not by a name`];
  const look = (name, within = step.within) =>
    waitFor((loose) => findControl(page, name, { index: step.index ?? 0, within, loose }), timeoutMs);
  const absent = (name) => missing(page, `no "${name}" to press${step.within ? ` in "${step.within}"` : ''}`, 'controls', appTrouble);

  // A key goes to whatever is there, so what it is meant for has to be there first, and ready.
  if (step.once) {
    let off = false;
    const ready = await waitFor(async (loose) => {
      const el = await findControl(page, step.once, { loose });
      const on = el !== null && (await el.isEnabled().catch(() => false));
      off = el !== null && !on;
      return on ? el : null;
    }, timeoutMs);
    if (off) throw new StepStopped('app', `"${step.once}" is there but stays switched off`);
    if (!ready) throw await missing(page, `no "${step.once}" on the screen`, 'both', appTrouble);
  }

  switch (step.action) {
    case 'click_xy':
      if (step.doubleClick) await page.mouse.dblclick(step.x, step.y);
      else await page.mouse.click(step.x, step.y);
      return byPlace(step.x, step.y);
    case 'click_text': {
      const until = Date.now() + timeoutMs;
      for (;;) {
        const el = await look(step.text);
        if (!el) throw await absent(step.text);
        if (await press(el, step.text, { doubleClick: step.doubleClick, timeoutMs })) return [];
        if (Date.now() > until) throw new StepStopped('app', `"${step.text}" is drawn anew all the time and can't be pressed`);
      }
    }
    case 'hold_xy':
    case 'hold_text': {
      let at = { x: step.x, y: step.y };
      // After a short press the same button says this for a moment, and still takes a full hold.
      const button = async (loose) =>
        (await findControl(page, step.text, { loose, within: step.within })) ??
        (await findControl(page, 'Keep holding until it is full', { loose: false }));
      if (step.action === 'hold_text') {
        // It takes no hold while it is off (a review that isn't read yet), and a hand that came down before that has to leave first.
        let off = false;
        const loc = await waitFor(async (loose) => {
          const el = await button(loose);
          const on = el !== null && (await el.isEnabled().catch(() => false));
          off = el !== null && !on;
          return on ? el : null;
        }, timeoutMs);
        if (off) throw new StepStopped('app', `"${step.text}" is there but stays switched off`);
        await loc?.waitForElementState('stable', ASK).catch(() => {});
        await loc?.scrollIntoViewIfNeeded(ASK).catch(() => {});
        const box = loc && (await loc.boundingBox().catch(() => null));
        if (!box) throw await absent(step.text);
        at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      }
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
      await waitMs(holdStepMs(step));
      // A person holds until it is full, however long a busy machine takes to draw it.
      const taken = step.action === 'hold_xy' || (await waitFor(async () => !(await button(false)), 6_000));
      await page.mouse.up();
      if (!taken) throw new StepStopped('app', `"${step.text}" was held until it had to be full, and nothing happened`);
      return step.action === 'hold_xy' ? byPlace(step.x, step.y) : [];
    }
    case 'type': {
      let text = String(step.text ?? '');
      if (typeof step.relativeToMarkBps === 'number') {
        const mark = await readVisibleMarkPrice(page);
        const price =
          mark &&
          computeRelativePrice(mark, step.relativeToMarkBps, {
            decimals: step.decimals ?? 2,
            decimalComma: step.decimalComma ?? locale === 'de-DE',
          });
        if (!price) throw await missing(page, "the market's price isn't on the screen, so no price was typed", 'fields', appTrouble);
        text = price;
      }
      await typeInto(page, step, text, { timeoutMs, appTrouble, delay: 25 });
      return [];
    }
    case 'type_credential': {
      const text = await credential(step.which);
      if (!text) throw new StepStopped('app', `the ${step.which} never came`);
      await typeInto(page, step, text, { timeoutMs, appTrouble, delay: 20 });
      return [];
    }
    case 'check_mail':
      await mail();
      return [];
    case 'select_text': {
      const list = await waitFor(
        () =>
          firstVisible(
            [page],
            (root) => [root.getByLabel(step.label, { exact: true })],
            0,
            (loc) => loc.evaluate((el) => el.tagName === 'SELECT', null, ASK).catch(() => false),
          ),
        timeoutMs,
      );
      if (!list) throw await absent(step.label);
      const choice = String(step.option);
      const has = await list.evaluate((el, want) => [...el.options].some((o) => o.value === want || o.label === want), choice);
      if (!has) throw new StepStopped('recording', `"${step.label}" has no "${choice}" any more`);
      await list.selectOption(choice, { timeout: timeoutMs });
      return [];
    }
    case 'press':
      await page.keyboard.press(String(step.keyName ?? step.key));
      return [];
    case 'scroll':
      await page.mouse.wheel(Number(step.deltaX ?? 0), Number(step.deltaY ?? 400));
      return [];
    case 'reload':
      await page.reload({ waitUntil: 'domcontentloaded' });
      return [];
    case 'back':
      await page.goBack({ waitUntil: 'domcontentloaded' });
      return [];
    case 'wait':
      await waitMs(waitStepMs(step));
      return [];
    default:
      throw new StepStopped('recording', `nobody knows how to do "${step.action}"`);
  }
}
