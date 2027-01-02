import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { pageLog } from './page-log.mjs';

const context = () => Object.assign(new EventEmitter(), { addInitScript: async () => {} });
const load = (url, parent = null) => ({ isNavigationRequest: () => true, frame: () => ({ parentFrame: () => parent }), url: () => url });

describe('pageLog', () => {
  // Catches: a walk whose page loaded itself again and that can't say why (#22209).
  it('tells in order what a page met and who led it away, once', async () => {
    const [log, c] = [pageLog(() => 'now'), context()];
    await log.hears(c);
    c.emit('request', load('https://app.test/trade/futures'));
    c.emit('request', load('https://frame.test/', {}));
    c.emit('weberror', { error: () => Object.assign(new Error('boom'), { stack: 'Error: boom\n    at Desk (desk.js:1:2)' }) });
    c.emit('console', { text: () => 'anything the app says' });
    c.emit('console', { text: () => 'intafaced.walk.left reload\n    at stopped (app.js:3:4)' });
    expect(log.told()).toEqual([
      'now the page loads: https://app.test/trade/futures',
      'now the page broke: Error: boom\n    at Desk (desk.js:1:2)',
      'now the app itself leaves the page: reload\n    at stopped (app.js:3:4)',
    ]);
    expect(log.told()).toEqual([]);
  });

  // Catches: a letter's code or a key in the public log of a run.
  it('keeps back what follows a path, and whatever is as long as a key', async () => {
    const [log, c] = [pageLog(() => 'now'), context()];
    await log.hears(c);
    c.emit('request', load('https://app.test/letter?code=123456#more'));
    c.emit('weberror', { error: () => ({ message: `bad key 0x${'ab'.repeat(32)}` }) });
    expect(log.told()).toEqual(['now the page loads: https://app.test/letter', 'now the page broke: bad key …']);
  });

  it('never stops a walk over something it can’t read, and holds only the last lines', async () => {
    const [log, c] = [pageLog(() => 'now'), context()];
    await log.hears(c);
    c.emit('request', {
      isNavigationRequest: () => true,
      frame: () => {
        throw new Error('no frame yet');
      },
    });
    for (let n = 0; n < 70; n++) c.emit('request', load(`https://app.test/${n}`));
    const told = log.told();
    expect(told).toHaveLength(60);
    expect(told.at(-1)).toBe('now the page loads: https://app.test/69');
  });
});
