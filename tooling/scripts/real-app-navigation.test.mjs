import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';

const { GONE, answerAfterNavigation, answersAfterNavigation } = await import('../../apps/customer/tests/real-app/navigation.mjs');

function fakePage({ before, after, frames = ['main'], late = false, newGone = null }) {
  const ev = new EventEmitter();
  const waiters = [];
  const main = { name: 'main' };
  const other = { name: 'child' };
  const respond = async (r) => {
    for (const w of [...waiters]) {
      let taken;
      try {
        taken = await w.pred(r);
      } catch (err) {
        waiters.splice(waiters.indexOf(w), 1);
        w.reject(err);
        continue;
      }
      if (taken) {
        waiters.splice(waiters.indexOf(w), 1);
        w.resolve(r);
      }
    }
  };
  const response = (name, startTime, body, gone = false) => ({
    name,
    url: () => 'http://127.0.0.1:3210/api/bank/trpc/ramps.destinations.list',
    status: () => 200,
    ok: () => true,
    headers: () => ({}),
    request: () => ({ method: () => 'GET', timing: () => ({ startTime }) }),
    text: async () => {
      if (gone instanceof Error) throw gone;
      if (gone) throw new Error('Response body is not available for a response that was navigated away from.');
      return JSON.stringify(body);
    },
  });
  const docRequest = { isNavigationRequest: () => true, frame: () => main, timing: () => ({ startTime: 2 }) };
  return {
    page: {
      mainFrame: () => main,
      on: (e, f) => ev.on(e, f),
      off: (e, f) => ev.off(e, f),
      listeners: () => ev.listenerCount('framenavigated') + ev.listenerCount('request'),
      waitForResponse: (pred) => new Promise((resolve, reject) => waiters.push({ pred, resolve, reject })),
      reload: async () => {
        await null;
        ev.emit('request', { isNavigationRequest: () => false, frame: () => main, timing: () => ({ startTime: 1 }) });
        ev.emit('request', docRequest);
        if (!late) await respond(response('old', 1, before));
        for (const f of frames) ev.emit('framenavigated', f === 'main' ? main : other);
        if (late) await respond(response('old', 1, before, true));
        if (newGone) await respond(response('new-gone', 3, null, newGone));
        await respond(response('new', newGone ? 4 : 3, after));
        for (const w of [...waiters]) w.reject(new Error('Timeout 30000ms exceeded while waiting for event "response"'));
        return { request: () => docRequest };
      },
    },
  };
}

const match = (r) => r.request().method() === 'GET' && /ramps\.destinations\.list/.test(r.url());
const reload = (page) => () => page.reload();
const read = async (a) => ({ status: a.status(), startedAt: a.request().timing().startTime, body: await a.json() });
{
  const { page } = fakePage({ before: { rows: ['old'] }, after: { rows: ['new'] } });
  const answer = await answerAfterNavigation(page, match, reload(page));
  assert.deepEqual(
    await read(answer),
    { status: 200, startedAt: 3, body: { rows: ['new'] } },
    "the reloaded page's own read, not the old page's",
  );
  assert.equal(page.listeners(), 0, 'the listeners are removed');
}
{
  const { page } = fakePage({ before: { rows: ['old'] }, after: { rows: ['new'] }, late: true });
  const answer = await answerAfterNavigation(page, match, reload(page));
  assert.deepEqual(await read(answer), { status: 200, startedAt: 3, body: { rows: ['new'] } }, 'the late old read is not the one read');
  assert.equal(page.listeners(), 0, 'the listeners are removed');
}
{
  const { page } = fakePage({ before: { rows: ['old'] }, after: { rows: ['new'] }, frames: ['child', 'main'] });
  assert.deepEqual(await (await answerAfterNavigation(page, match, reload(page))).json(), { rows: ['new'] });
}
{
  const { page } = fakePage({ before: { rows: ['old'] }, after: { rows: ['new'] } });
  const answers = await answersAfterNavigation(page, [match, (r) => match(r) && r.name === 'new'], reload(page));
  assert.deepEqual(await Promise.all(answers.map((a) => a.json())), [{ rows: ['new'] }, { rows: ['new'] }]);
  assert.equal(page.listeners(), 0, 'the listeners are removed');
}
{
  const gone = new Error('response.text: Protocol error (Network.getResponseBody): No data found for resource with given identifier');
  assert.ok(GONE.test(gone.message) && GONE.test('No resource with given identifier found'), "the browser's two wordings");
  const { page } = fakePage({ before: { rows: ['old'] }, after: { rows: ['new'] }, newGone: gone });
  const answer = await answerAfterNavigation(page, match, reload(page));
  assert.deepEqual(
    await read(answer),
    { status: 200, startedAt: 4, body: { rows: ['new'] } },
    "a gone body is skipped for the page's next read",
  );
  assert.equal(page.listeners(), 0, 'the listeners are removed');
}
{
  const gone = new Error('No data found for resource with given identifier');
  const { page } = fakePage({ before: { rows: ['old'] }, after: { rows: ['new'] }, newGone: gone });
  await assert.rejects(
    answerAfterNavigation(page, (r) => match(r) && r.name !== 'new', reload(page)),
    (err) => err === gone,
  );
  assert.equal(page.listeners(), 0, 'the listeners are removed');
}
{
  const broken = new Error('Target page, context or browser has been closed');
  const { page } = fakePage({ before: { rows: ['old'] }, after: { rows: ['new'] }, newGone: broken });
  await assert.rejects(answerAfterNavigation(page, match, reload(page)), /has been closed/);
}
console.log("real-app navigation: an answer is read from the page's next navigation only");
