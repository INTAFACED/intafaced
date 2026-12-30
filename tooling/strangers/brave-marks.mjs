// One real browser connection to a local practice stack. Only the practice market is driven.
// Observe socket messages, rendered position cells and the venue independently. Log no raw traffic or account text.
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { formatMoneyUnits, HALF_CENT_UNITS, parseMoneyUnits, sameMoneyUnits } from './money-units.mjs';

const say = (label, values) => console.log('[mark-test]', label, JSON.stringify(values));
const decimal = (raw) => {
  const units = parseMoneyUnits(raw);
  return units === null ? null : formatMoneyUnits(units);
};
async function until(read, ready, timeout = 20000) {
  const start = Date.now();
  for (;;) {
    const value = await read();
    if (ready(value) || Date.now() - start >= timeout) return value;
    await wait(200);
  }
}

function observe(page) {
  const stream = { frames: 0, sockets: 0, closed: new Set(), marks: [] };
  page.on('websocket', (ws) => {
    const url = new URL(ws.url());
    if (url.pathname !== '/ws/stream' || url.host !== new URL(page.url()).host) return;
    const socket = ++stream.sockets;
    ws.on('close', () => stream.closed.add(socket));
    ws.on('framereceived', ({ payload }) => {
      stream.frames++;
      let frame;
      try {
        frame = JSON.parse(String(payload));
      } catch {
        return;
      }
      if (frame.ch !== 'marks') return;
      const mark = decimal(frame.data?.marks?.['BTC-PERP']);
      if (mark === null) return;
      const item = { socket, mark, snapshot: frame.data.type === 'snapshot', at: Date.now() };
      stream.marks.push(item);
      say('BTC received', item);
    });
  });
  return stream;
}

async function position(page) {
  const [value] = await page.locator('table.openPositions:visible tr[data-market="BTC-PERP"]').evaluateAll((rows) =>
    rows.map((row) => {
      const mark = row.cells[4],
        pnl = row.cells[5];
      const onScreen = (cell) => {
        const r = cell.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && cell.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      };
      return { mark: mark.innerText, pnl: pnl.innerText.split(/\s/)[0], visible: onScreen(mark) && onScreen(pnl) };
    }),
  );
  return { mark: decimal(value?.mark), pnl: decimal(value?.pnl), visible: value?.visible ?? false };
}

const question = 'What is my leverage?';
async function answer(page) {
  const panel = page.locator('dialog[open] .cmdPanel');
  const [text] = await panel.locator('.inkbody:visible').allInnerTexts();
  const open = (await panel.locator('input[role=combobox]').evaluateAll((inputs) => inputs.map((input) => input.value)))[0] === question;
  return {
    open,
    fresh: /Your trades are worth/.test(text),
    stale: /current risk can.t be confirmed/i.test(text),
    dated: /last read/i.test(text),
    value: decimal(text?.match(/\$[\d,]+(?:\.\d+)?/)?.[0]),
    figures: /\$|\d×|times what lies/.test(text),
  };
}

export async function checkMarks(page, ask, venueUrl, load, failures) {
  assert.ok(['localhost', '127.0.0.1'].includes(new URL(venueUrl).hostname));
  const stream = observe(page);
  await load(page);
  const start = await page.evaluate(() => performance.timeOrigin);
  const check = (condition, label) => {
    if (!condition) {
      failures.push(label);
      say('FAILED', label);
    }
  };
  const move = async (price) => {
    const at = Date.now();
    const reply = await fetch(venueUrl + '/test/set-mark', {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ symbol: 'BTC-PERP', price }),
      signal: AbortSignal.timeout(5000),
    });
    assert.ok(reply.ok && (await reply.json()).ok);
    say('TEST market', { price, at });
    return at;
  };
  const venue = async (price) => {
    const row = await until(
      async () => (await ask('/positions'))[0],
      (p) => sameMoneyUnits(p?.markPrice, price),
    );
    assert.ok(row?.symbol === 'BTC-PERP' && sameMoneyUnits(row.markPrice, price));
    return row;
  };
  const desk = async (price, at) => {
    const row = await venue(price);
    const matches = (view) => view.visible && view.mark === price && sameMoneyUnits(view.pnl, row.unrealisedPnl, HALF_CENT_UNITS);
    const view = await until(() => position(page), matches);
    const visibleMs = Date.now() - at;
    const frame = await until(
      () => stream.marks.at(-1),
      (item) => item?.mark === price,
      5000,
    );
    say('position', { price, venuePnl: decimal(row.unrealisedPnl), view, visibleMs, socket: frame?.socket, received: frame?.mark });
    check(matches(view), 'visible mark and P&L ' + price);
    check(frame?.mark === price, 'BTC stream ' + price);
    return row;
  };
  const fresh = async (row, label) => {
    const expected = formatMoneyUnits((parseMoneyUnits(row.size) * parseMoneyUnits(row.markPrice)) / parseMoneyUnits('1'));
    const matches = (a) => a.open && a.fresh && !a.stale && sameMoneyUnits(a.value, expected, HALF_CENT_UNITS);
    const a = await until(() => answer(page), matches);
    say(label, { ...a, expected });
    check(matches(a), label);
  };
  await desk('60000', start);
  const before = { frames: stream.frames, marks: stream.marks.length };
  await wait(5000);
  say('unchanged for 5s', {
    frames: stream.frames - before.frames,
    btcFrames: stream.marks.length - before.marks,
    view: await position(page),
  });
  check(stream.frames > before.frames, 'transport alive');
  await desk('60300', await move('60300'));
  const open = await desk('59800', await move('59800'));
  await page.keyboard.press('Control+k');
  const search = page.locator('dialog[open] .cmdPanel');
  await search.getByRole('combobox').fill(question);
  await fresh(open, 'search before');
  const live = stream.marks.at(-1)?.socket;
  let changed;
  try {
    const cut = Date.now();
    await page.context().setOffline(true);
    await page.waitForFunction(() => !navigator.onLine);
    const a = await until(
      () => answer(page),
      (view) => view.open && view.stale && !view.fresh && !view.figures,
    );
    say('offline', { ...a, ms: Date.now() - cut, closed: stream.closed.has(live) });
    check(a.open && a.stale && !a.fresh && !a.figures, 'stale answer');
    await move('60600');
    changed = await venue('60600');
    await wait(5000);
    const still = await answer(page);
    const last = stream.marks.at(-1);
    say('offline after move', { ...still, closed: stream.closed.has(live), venue: decimal(changed.markPrice), last: last?.mark });
    check(still.open && still.stale && !still.fresh && !still.figures, 'stale while market changes');
    check(stream.closed.has(live) && last?.mark === '59800', 'genuine stream break');
  } finally {
    await page.context().setOffline(false);
  }
  const resumed = Date.now();
  await page.waitForFunction(() => navigator.onLine);
  await fresh(changed, 'search recovered');
  const next = await until(
    () => stream.marks.at(-1),
    (item) => item?.mark === '60600',
  );
  say('reconnect', { ms: Date.now() - resumed, from: live, to: next?.socket, mark: next?.mark, snapshot: next?.snapshot });
  check(next?.socket > live && next.mark === '60600', 'new socket catches up');
  await search.getByRole('button', { name: 'Close search' }).click();
  await desk('60600', resumed);
  await desk('60100', await move('60100'));
  check((await page.evaluate(() => performance.timeOrigin)) === start, 'no reload');
  assert.equal((await ask('/open-orders')).length, 1);
  assert.equal((await ask('/order-history')).filter((h) => !h.order.trigger && !h.order.reduceOnly).length, 1);
  say('complete', { frames: stream.frames, btcFrames: stream.marks.length, failures: failures.length });
}
