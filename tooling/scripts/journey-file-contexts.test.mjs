import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { makeFileContexts } from './journey-file-contexts.mjs';

const A = '/real-app/J-a.pw.mjs';
const B = '/real-app/J-b.pw.mjs';

function fakeContext({ fails = false } = {}) {
  const context = new EventEmitter();
  context.closed = false;
  context.close = async () => {
    if (fails) throw new Error('Target page, context or browser has been closed');
    context.closed = true;
    context.emit('close');
  };
  return context;
}

test("file B's first hook closes what file A left open, keeps its own and the worker's, and a failed close is not B's", async () => {
  const contexts = makeFileContexts();
  const leftA = fakeContext();
  const brokenA = fakeContext({ fails: true });
  const closedA = fakeContext();
  const worker = fakeContext();
  contexts.opened(leftA, A);
  contexts.opened(brokenA, A);
  contexts.opened(closedA, A);
  contexts.opened(worker, null);
  await closedA.close();
  assert.equal(await contexts.enter(A, (c) => c.close()), 0, "a file's own contexts stay open for all its tests");
  const closing = [];
  const close = (c) => (closing.push(c), c.close());
  assert.equal(await contexts.enter(B, close), 2, 'resolves even though one close throws');
  assert.deepEqual(closing, [leftA, brokenA]);
  assert.equal(leftA.closed, true);
  assert.equal(worker.closed, false, 'a context no file opened is never closed here');
  const ownB = fakeContext();
  contexts.opened(ownB, B);
  assert.equal(await contexts.enter(B, close), 0, "B's next test keeps its beforeAll page");
  assert.equal(ownB.closed, false);
  assert.equal(await contexts.enter(A, close), 1, 'and the file after B closes it');
  assert.equal(await contexts.enter(B, close), 0, 'a closed context is closed once');
});
