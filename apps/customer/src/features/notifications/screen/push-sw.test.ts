import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../../../../public/push-sw.js', import.meta.url), 'utf8');
const ORIGIN = 'https://app.test';

function press(href: unknown, nested = false): string {
  const handlers: Record<string, (event: unknown) => void> = {};
  const shown: { data: unknown }[] = [];
  const opened: string[] = [];
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (name: string, handler: (event: unknown) => void) => (handlers[name] = handler),
    registration: { showNotification: (_title: string, options: { data: unknown }) => shown.push(options) },
    clients: { openWindow: (url: string) => opened.push(url) },
  };
  runInNewContext(source, { self, URL });
  const waitUntil = () => {};
  const payload = nested ? { title: 'TEST notice', data: { href } } : { title: 'TEST notice', href };
  handlers.push!({ data: { json: () => payload }, waitUntil });
  handlers.notificationclick!({ notification: { close: () => {}, data: shown[0]!.data }, waitUntil });
  return opened[0]!;
}

describe('a message that comes late', () => {
  const body = (at: unknown, more: { body?: string; moment?: unknown } = {}): string => {
    const handlers: Record<string, (event: unknown) => void> = {};
    const shown: { body: string }[] = [];
    const self = {
      location: { origin: ORIGIN },
      addEventListener: (name: string, handler: (event: unknown) => void) => (handlers[name] = handler),
      registration: { showNotification: (_title: string, options: { body: string }) => shown.push(options) },
    };
    runInNewContext(source, { self, URL });
    handlers.push!({ data: { json: () => ({ title: 'SOL', body: 'SOL has no stop.', at, ...more }) }, waitUntil: () => {} });
    return shown[0]!.body;
  };
  // Catches: "4% from a forced close" on a phone that was off all night, as if it were so now.
  it('says when it happened, and nothing of it when it comes at once or brings no time', () => {
    for (const at of [Date.now() - 20_000, undefined, 'x', null]) expect(body(at)).toBe('SOL has no stop.');
    const then = new Date(Date.now() - 2 * 86_400_000);
    expect(body(then.getTime())).toMatch(/^.*\d{1,2}[:.]\d{2}.* · SOL has no stop\.$/);
    expect(body(then.getTime())).toContain(String(then.getDate()));
  });
  // Catches: "from 1 January 2027 at 11:24 UTC" read in Bali at 19:23, where it means in one minute and sounds like a whole night.
  it('writes the time that it warns of in the time of the device, and keeps the words with their zone when it can’t', () => {
    const words = '1 January 2027 at 11:24 UTC';
    const told = (moment: unknown) => body(Date.now(), { body: `It can leave from ${words}. Stop it before then.`, moment });
    const noon = new Date().setHours(12, 4, 0, 0);
    expect(told({ text: words, at: noon })).toBe('It can leave from 12:04. Stop it before then.');
    const later = new Date(new Date(noon).setDate(new Date(noon).getDate() + 3));
    const month = later.toLocaleDateString('en-GB', { month: 'short' });
    expect(told({ text: words, at: later.getTime() })).toBe(`It can leave from ${later.getDate()} ${month}, 12:04. Stop it before then.`);
    for (const moment of [
      undefined,
      null,
      'x',
      { text: words },
      { text: words, at: null },
      { text: words, at: 9e15 },
      { text: '', at: noon },
    ])
      expect(told(moment)).toContain(words);
  });
});

describe('the alarm of a host', () => {
  const ring = (alarm: unknown) => {
    const handlers: Record<string, (event: unknown) => void> = {};
    const shown: Record<string, unknown>[] = [];
    const opened: string[] = [];
    const self = {
      location: { origin: ORIGIN },
      addEventListener: (name: string, handler: (event: unknown) => void) => (handlers[name] = handler),
      registration: { showNotification: (_title: string, options: Record<string, unknown>) => shown.push(options) },
      clients: { openWindow: (url: string) => opened.push(url) },
    };
    runInNewContext(source, { self, URL });
    handlers.push!({ data: { json: () => ({ title: 'svc-trade is down', body: 'x', alarm }) }, waitUntil: () => {} });
    handlers.notificationclick!({ notification: { close: () => {}, data: shown[0]!.data }, waitUntil: () => {} });
    return { shown: shown[0]!, opened };
  };
  // Catches: the second ring of an alarm that replaces the first one without a sound, and a page for the answer that opens on the machine that is down.
  it('rings again each time and opens the page for the answer, wherever that is', () => {
    const answer = 'https://copy.test/alarm/answer?id=site-gone';
    const { shown, opened } = ring({ id: 'site-gone', answer });
    expect(shown).toMatchObject({ tag: 'alarm:site-gone', renotify: true, requireInteraction: true });
    expect(opened).toEqual([answer]);
  });
  it('opens nothing else that way', () => {
    for (const answer of ['https://evil.example/', 'http://copy.test/alarm/answer?id=1', 'javascript:alert(1)', 7])
      expect(ring({ id: 'x', answer }).opened).toEqual([`${ORIGIN}/notifications`]);
  });
});

describe('the push worker opens only this site', () => {
  it('opens the notice room and stop deep-link on this site', () => {
    expect(press('/notice/n-1?x=1#top')).toBe(`${ORIGIN}/notice/n-1?x=1#top`);
    expect(press('/trade/futures?symbol=BTC-PERP&stop=1')).toBe(`${ORIGIN}/trade/futures?symbol=BTC-PERP&stop=1`);
    expect(press('/trade/futures?symbol=BTC-PERP&stop=1', true)).toBe(`${ORIGIN}/trade/futures?symbol=BTC-PERP&stop=1`);
  });

  // Catches: a warning about protected money that opens the list of messages, while the request and its Stop are two pages away.
  it('opens the protected money where the request stands', () => {
    expect(press('/uc/account?kept=protect')).toBe(`${ORIGIN}/uc/account?kept=protect`);
  });

  it('opens the inbox for a link that would leave the site, however it is spelled', () => {
    for (const href of [
      '/..//evil.example',
      '//evil.example/x',
      'https://evil.example/',
      '/\\evil.example',
      'javascript:alert(1)',
      undefined,
    ]) {
      expect(new URL(press(href)).origin).toBe(ORIGIN);
    }
    expect(press('//evil.example/x')).toBe(`${ORIGIN}/notifications`);
  });

  it('forwards 6-digit verification notices to open same-origin windows without extra payload fields', async () => {
    const handlers: Record<string, (event: unknown) => void> = {};
    const pending: Promise<unknown>[] = [];
    const posted: unknown[] = [];
    const navigated: string[] = [];
    let focused = false;
    const self = {
      location: { origin: ORIGIN },
      addEventListener: (name: string, handler: (event: unknown) => void) => (handlers[name] = handler),
      registration: { showNotification: async () => {} },
      clients: {
        matchAll: async () => [
          {
            url: `${ORIGIN}/home`,
            postMessage: (msg: unknown) => posted.push(msg),
            navigate: async (url: string) => {
              navigated.push(url);
            },
            focus: async () => {
              focused = true;
            },
          },
        ],
        openWindow: async () => {},
      },
    };
    runInNewContext(source, { self, URL });
    const waitUntil = (p: Promise<unknown>) => {
      pending.push(p);
    };

    handlers.push!({ data: { json: () => ({ title: 'Confirm device', body: 'Your code is 482913.' }) }, waitUntil });
    await Promise.all(pending.splice(0));
    expect(posted).toEqual([{ type: 'intafaced:push-verify', body: 'Your code is 482913.' }]);

    // Trade warning with an href (either top-level or nested under data.href) never triggers verification postMessage.
    handlers.push!({
      data: {
        json: () => ({ title: 'BTC has no stop', body: 'Worst day could cost $123456.', href: '/trade/futures?symbol=BTC-PERP&stop=1' }),
      },
      waitUntil,
    });
    handlers.push!({
      data: {
        json: () => ({
          title: 'BTC has no stop',
          body: 'Worst day could cost $123456.',
          data: { href: '/trade/futures?symbol=BTC-PERP&stop=1' },
        }),
      },
      waitUntil,
    });
    await Promise.all(pending.splice(0));
    expect(posted).toHaveLength(1);

    // Clicking the notification navigates and focuses an existing same-origin tab when one is open.
    handlers.notificationclick!({
      notification: { close: () => {}, data: { href: `${ORIGIN}/trade/futures?symbol=BTC-PERP&stop=1` } },
      waitUntil,
    });
    await Promise.all(pending.splice(0));
    expect(navigated).toEqual([`${ORIGIN}/trade/futures?symbol=BTC-PERP&stop=1`]);
    expect(focused).toBe(true);
  });

  it('claims clients on activate and falls back to openWindow when navigate rejects on an uncontrolled tab', async () => {
    const handlers: Record<string, (event: unknown) => void> = {};
    const pending: Promise<unknown>[] = [];
    const opened: string[] = [];
    let skipped = false;
    let claimed = false;
    const self = {
      location: { origin: ORIGIN },
      skipWaiting: () => {
        skipped = true;
      },
      addEventListener: (name: string, handler: (event: unknown) => void) => (handlers[name] = handler),
      registration: { showNotification: async () => {} },
      clients: {
        claim: async () => {
          claimed = true;
        },
        matchAll: async () => [
          {
            url: `${ORIGIN}/home`,
            navigate: async () => {
              throw new TypeError('Cannot navigate uncontrolled client');
            },
            focus: async () => {
              throw new Error('must not focus a tab that failed to navigate');
            },
          },
        ],
        openWindow: async (url: string) => {
          opened.push(url);
        },
      },
    };
    runInNewContext(source, { self, URL });
    const waitUntil = (p: Promise<unknown>) => {
      pending.push(p);
    };

    handlers.install!({});
    expect(skipped).toBe(true);

    handlers.activate!({ waitUntil });
    await Promise.all(pending.splice(0));
    expect(claimed).toBe(true);

    handlers.notificationclick!({
      notification: { close: () => {}, data: { href: `${ORIGIN}/trade/futures?symbol=BTC-PERP&stop=1` } },
      waitUntil,
    });
    await Promise.all(pending.splice(0));
    expect(opened).toEqual([`${ORIGIN}/trade/futures?symbol=BTC-PERP&stop=1`]);
  });

  // Catches: a balance on a locked screen of somebody who hides amounts, and a fill that rings on the phone while they look at it in the app.
  it('shows amounts only where the app said this device shows them, and stays quiet about a fill somebody is looking at', async () => {
    const say = async (kept: string | null, notice: object, look?: { userAgent: string; focused: boolean }) => {
      const handlers: Record<string, (event: unknown) => void> = {};
      const shown: { title: string; body: string; tag?: string }[] = [];
      const pending: Promise<unknown>[] = [];
      const self = {
        location: { origin: ORIGIN },
        addEventListener: (name: string, handler: (event: unknown) => void) => (handlers[name] = handler),
        registration: {
          showNotification: async (title: string, { body, tag }: { body: string; tag?: string }) =>
            void shown.push({ title, body, ...(tag ? { tag } : {}) }),
        },
        caches: { open: async () => ({ match: async () => (kept === null ? undefined : { text: async () => kept }) }) },
        navigator: { userAgent: look?.userAgent ?? 'Safari' },
        clients: { matchAll: async () => [{ url: ORIGIN, focused: look?.focused ?? false, visibilityState: 'visible' }] },
      };
      runInNewContext(source, { self, URL });
      handlers.push!({ data: { json: () => notice }, waitUntil: (p: Promise<unknown>) => pending.push(p) });
      await Promise.all(pending);
      return shown;
    };
    const fill = {
      title: 'Order filled',
      body: 'buy •••• on ETH',
      full: { title: 'Order filled', body: 'buy 2 on ETH' },
      href: '/x',
      calm: true,
    };
    expect(await say('shown', fill)).toEqual([{ title: 'Order filled', body: 'buy 2 on ETH' }]);
    for (const kept of ['hidden', null]) expect(await say(kept, fill)).toEqual([{ title: 'Order filled', body: 'buy •••• on ETH' }]);
    const chrome = 'Mozilla/5.0 Chrome/140 Safari/537';
    expect(await say('shown', fill, { userAgent: chrome, focused: true })).toEqual([]);
    expect(await say('shown', fill, { userAgent: chrome, focused: false })).toHaveLength(1);
    expect(await say('shown', fill, { userAgent: 'iPhone Safari', focused: true })).toHaveLength(1);
    const danger = { title: 'BTC has no stop loss', body: 'b', href: '/trade/futures?symbol=BTC-PERP&stop=1' };
    // A forced close that gets near after a missing stop rings too, so the two never share a name.
    for (const tag of ['unprotected', 'forced'])
      expect(await say('shown', { ...danger, tag }, { userAgent: chrome, focused: true })).toEqual([
        { title: danger.title, body: danger.body, tag: `trade:BTC-PERP:${tag}` },
      ]);
  });
});
