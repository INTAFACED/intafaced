// One real browser connection to a local practice stack. Only the practice market is driven.
// Observe socket messages, rendered position cells and the venue independently. Log no raw traffic or account text.
import assert from 'node:assert/strict';
import { createServer, connect } from 'node:net';
import { once } from 'node:events';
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

// A second failure mode, independent of Chromium's offline emulation. Drop only the TCP
// connection to the practice stream, leaving the browser, app, HTTP and server state untouched.
const sockets = new Set();
let paused = false;
export async function interruptTestStream(during) {
  const count = sockets.size;
  paused = true;
  try {
    for (const client of sockets) client.destroy();
    await during();
    await wait(5000);
  } finally {
    paused = false;
  }
  return count;
}
export async function withLine(run) {
  const upstream = Number(process.env.TEST_STREAM_PORT);
  assert.ok(Number.isInteger(upstream) && upstream > 0 && upstream < 65536);
  const local = new URL(process.env.CUSTOMER_WS_URL);
  assert.equal(local.hostname, '127.0.0.1');
  const bridge = createServer((client) => {
    if (paused) return client.destroy();
    const server = connect(upstream, '127.0.0.1');
    sockets.add(client);
    client.on('error', () => client.destroy());
    server.on('error', () => server.destroy());
    server.once('close', () => client.destroy());
    client.once('close', () => {
      sockets.delete(client);
      server.destroy();
    });
    client.pipe(server).pipe(client);
  });
  bridge.listen(Number(local.port), local.hostname);
  await once(bridge, 'listening');
  try {
    await run();
  } finally {
    bridge.close();
    for (const client of sockets) client.destroy();
  }
}
async function book(page) {
  return page.locator('.ladder:visible').evaluateAll((els) =>
    els
      .map((el) => ({
        old: el.classList.contains('before'),
        firstAsk: el.querySelector('.asks .level span')?.innerText.replace(/[^0-9.]/g, ''),
        firstBid: el.querySelector('.bids .level span')?.innerText.replace(/[^0-9.]/g, ''),
      }))
      .slice(0, 3),
  );
}
async function observe(page) {
  const dev = await page.context().newCDPSession(page);
  await dev.send('Network.enable');
  dev.on('Network.webSocketHandshakeResponseReceived', (e) => say('handshake', e.response.status));
  dev.on('Network.webSocketFrameError', (e) =>
    say('frame error', e.errorMessage.match(/ERR_[A-Z_]+|response code: \d+|connection establishment/i)?.[0] ?? 'other'),
  );
  const stream = { frames: 0, sockets: 0, closed: new Set(), marks: [], refused: 0, accepted: 0, largest: 0 };
  page.on('websocket', (ws) => {
    const url = new URL(ws.url());
    if (url.pathname !== '/ws/stream' || url.host !== new URL(page.url()).host) return;
    const socket = ++stream.sockets;
    let sent = 0,
      received = 0;
    ws.on('close', () => {
      stream.closed.add(socket);
      say('close', { socket, sent, received });
    });
    ws.on('framesent', ({ payload }) => {
      sent++;
      try {
        const frame = JSON.parse(String(payload));
        if (frame.channels) stream.largest = Math.max(stream.largest, frame.channels.length);
        if (frame.op === 'subscribe')
          say('subscribe', { socket, count: frame.channels?.length, marks: frame.channels?.some((c) => c.ch === 'marks') });
      } catch {
        /* No raw traffic. */
      }
    });
    ws.on('framereceived', ({ payload }) => {
      stream.frames++;
      received++;
      let frame;
      try {
        frame = JSON.parse(String(payload));
      } catch {
        return;
      }
      if (frame.op === 'error') stream.refused++;
      if (frame.op === 'ack') {
        stream.refused += frame.results.filter((r) => !r.ok).length;
        stream.accepted += frame.results.filter((r) => r.ok).length;
      }
      if (frame.op === 'ack') say('ack', { socket, ok: frame.results?.filter((r) => r.ok).length, total: frame.results?.length });
      if (frame.op === 'error') say('service refusal', { socket, budget: /budget/.test(frame.message) });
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

export async function checkMarks(page, ask, venueUrl, load, failures, cycle) {
  assert.ok(['localhost', '127.0.0.1'].includes(new URL(venueUrl).hostname));
  const stream = await observe(page);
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
    const visibleMs = Math.round(Date.now() - at);
    say('book at ' + price, await book(page));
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
  const initial = stream.marks.at(-1)?.socket;
  const cutLine = Date.now();
  say('cut TCP only', { initial, connections: sockets.size });
  paused = true;
  try {
    for (const client of sockets) client.destroy();
    await move('60400');
    await venue('60400');
    await wait(750);
  } finally {
    paused = false;
  }
  const returned = await until(
    () => stream.marks.at(-1),
    (item) => item?.mark === '60400',
  );
  say('TCP recovery', { ms: Date.now() - cutLine, initial, returned, online: await page.evaluate(() => navigator.onLine) });
  check(stream.closed.has(initial) && returned?.socket > initial && returned.mark === '60400', 'TCP recovery');
  await desk('60400', cutLine);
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
  await search.getByRole('button', { name: 'Close search' }).click();
  await desk('60600', resumed);
  const next = await until(
    () => stream.marks.at(-1),
    (item) => item?.mark === '60600',
  );
  say('reconnect', { ms: Date.now() - resumed, from: live, to: next?.socket, mark: next?.mark, snapshot: next?.snapshot });
  check(next?.socket > live && next.mark === '60600', 'new socket catches up');
  await desk('60100', await move('60100'));
  say('after browser offline', { sockets: stream.sockets, frames: stream.frames, book: await book(page) });
  if (stream.marks.at(-1)?.mark !== '60100') {
    // A second tab answers whether this same stack is available while the original tab is retrying.
    const control = await page.context().newPage();
    const other = await observe(control);
    await control.goto(new URL('/trade/futures', page.url()).href);
    await until(
      () => other.marks.at(-1),
      (item) => item?.mark === '60100',
      10000,
    );
    await wait(3000);
    say('same stack second tab', {
      original: stream.marks.at(-1),
      other: other.marks.at(-1),
      otherFrames: other.frames,
      book: await book(control),
    });
    await control.close();
    await page.bringToFront();
    await wait(5000);
    say('original after refocus', { last: stream.marks.at(-1), frames: stream.frames, book: await book(page) });
  }
  const recovered = stream.marks.at(-1)?.socket;
  if (stream.marks.at(-1)?.mark === '60100') {
    // Give every watchlist time to fill, then churn the active panels. HTTP polling alone cannot pass.
    await wait(12000);
    await desk('60200', await move('60200'));
    for (let i = 0; i < 3; i++) await cycle(page);
    await wait(12000);
    await desk('60500', await move('60500'));
    check(stream.marks.at(-1)?.socket === recovered && !stream.closed.has(recovered), 'recovered stream survives workspace changes');
  }
  say('stream verdict', { refused: stream.refused, accepted: stream.accepted, largest: stream.largest, sockets: stream.sockets });
  check(stream.refused === 0 && stream.accepted > 0 && stream.largest <= 32, 'accepted operations within practice limits');
  check((await page.evaluate(() => performance.timeOrigin)) === start, 'no reload');
  assert.equal((await ask('/open-orders')).length, 1);
  assert.equal((await ask('/order-history')).filter((h) => !h.order.trigger && !h.order.reduceOnly).length, 1);
  say('complete', { frames: stream.frames, btcFrames: stream.marks.length, failures: failures.length });
}
