import assert from 'node:assert/strict';
import test from 'node:test';
import { answerAfterNavigation } from '../../apps/customer/tests/real-app/navigation.mjs';

test("a walk reads the reloaded page's own answer, never one the old page asked for", async () => {
  const main = {};
  const on = {};
  const answer = (startTime, body) => ({
    url: () => 'http://127.0.0.1/api/x',
    status: () => 200,
    request: () => ({ timing: () => ({ startTime }) }),
    text: async () => JSON.stringify(body),
  });
  const arrived = [];
  const page = {
    mainFrame: () => main,
    on: (event, f) => (on[event] = f),
    off: () => {},
    waitForResponse: async (match) => {
      await null;
      for (const r of arrived) {
        r.before();
        if (await match(r.answer)) return;
      }
      throw new Error('no answer');
    },
  };
  const commit = () => on.framenavigated(main);
  arrived.push({ before: () => {}, answer: answer(1, 'old, before the reload') });
  arrived.push({ before: commit, answer: answer(1, 'old, late') });
  arrived.push({ before: () => {}, answer: answer(3, 'new') });
  const reload = async () => on.request({ isNavigationRequest: () => true, frame: () => main, timing: () => ({ startTime: 2 }) });
  assert.equal(await (await answerAfterNavigation(page, () => true, reload)).json(), 'new');
  await assert.rejects(
    answerAfterNavigation(page, () => false, reload),
    /no answer/,
  );
});
