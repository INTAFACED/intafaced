// The phone of a walk started with `--on iphone` or `--on android`. A step has it as `t`. It sees the page by the names a person reads, and
// touches the glass itself: what the keyboard or a bar covers can't be pressed here either, and the step says what lay on top.
import path from 'node:path';
import * as eyes from './eyes.mjs';

const { PUBLIC, ZONE, fail, freshTester, here, mailedCode, wait } = await import('../kit.mjs');
const wanted = (want) => (want instanceof RegExp ? { pattern: want.source, flags: want.flags } : { want });
const TAP_MS = 60;

export async function phoneOf(kind, { say }) {
  const maker = (await import(`./${kind}.mjs`))[kind];
  const device = await maker({ say, zone: ZONE, door: here.door, spki: here.spki });
  const js = (f, ...args) => device.run(typeof f === 'string' ? f : `(${f})(${args.map((a) => JSON.stringify(a)).join(', ')})`);
  let known = null;
  let opened = false;
  /** Where the page's own corner lies on the glass. It changes with the keyboard, the bars and the way the phone is held. */
  async function corner(view) {
    const like = [view.w, view.h, view.top, view.left, view.height, view.scale].join();
    if (known?.like === like) return known;
    const per = device.per(view) * view.scale;
    const at = await device.middle();
    for (let go = 1; go <= 3; go++) {
      await js(eyes.pane);
      await device.touch(at.x, at.y, TAP_MS);
      for (let i = 0; i < 10; i++) {
        const l = await js(eyes.landed);
        if (l) return (known = { like, per, x: at.x - (l.x - view.left) * per, y: at.y - (l.y - view.top) * per });
        await wait(150);
      }
    }
    await js(eyes.unpane);
    return fail('a touch on the glass never reached the page');
  }
  const onGlass = async ({ x, y }, view) => {
    const c = await corner(view);
    return { x: c.x + (x - view.left) * c.per, y: c.y + (y - view.top) * c.per };
  };
  const see = (want, more = {}) => js(eyes.eyes, { ...wanted(want), ...more });
  /** Waits until it is there, on, and lies still. */
  async function there(want, { most = 15_000, off = false, ...more } = {}) {
    let last = null;
    for (const end = performance.now() + most; ; await wait(200)) {
      const now = await see(want, more);
      if (now.there && (off || !now.off) && last && Math.abs(last.at.y - now.at.y) < 1 && Math.abs(last.at.x - now.at.x) < 1) return now;
      last = now.there ? now : null;
      if (performance.now() > end)
        return fail(
          `"${want}" is ${now.there ? (now.off ? 'there and off' : 'there and moves') : 'not there'}. There are: ${await js(eyes.names)}`,
        );
    }
  }
  /** Brings it into the free part of the screen with a finger, as a person scrolls. */
  async function reach(want, more) {
    let one = await there(want, more);
    for (let i = 0; i < 12 && (!one.free || one.under); i++) {
      const { view, at } = one;
      const middle = view.top + view.height / 2;
      if (one.free && one.under) {
        // Something lies on top although it is on the screen: a bar at the edge. A little way further in it may be free.
        if (Math.abs(at.y - middle) < view.height * 0.2 || i > 5) break;
      }
      const far = Math.max(-view.height * 0.45, Math.min(view.height * 0.45, at.y - middle));
      const from = await onGlass({ x: view.left + view.width * 0.5, y: middle + far / 2 }, view);
      const to = await onGlass({ x: view.left + view.width * 0.5, y: middle - far / 2 }, view);
      await device.drag(from, to, 350);
      await wait(700);
      const next = await there(want, more);
      if (Math.abs(next.at.y - at.y) < 2) {
        one = next;
        break;
      }
      one = next;
    }
    if (!one.free)
      fail(`"${want}" can't be brought onto the free part of the screen: ${JSON.stringify(one.at)} in ${JSON.stringify(one.view)}`);
    if (one.under) fail(`"${want}" is on the screen and ${one.under} lies on top of it`);
    return one;
  }
  const press = async (want, ms, more) => {
    const one = await reach(want, more);
    const { x, y } = await onGlass(one.at, one.view);
    await js(eyes.hear);
    await device.touch(x, y, ms);
    return one;
  };
  const t = {
    kind: device.kind,
    device,
    native: device.native,
    js,
    see,
    there,
    names: () => js(eyes.names),
    text: () => js(() => document.body.innerText.replace(/\s*\n\s*/g, ' | ')),
    heard: () => js(() => (window.__heard ?? []).splice(0)),
    state: () => js(eyes.eyes, { want: '\u0000' }).then((s) => s.view),
    /** One touch on it, where it lies. */
    tap: (want, more) => press(want, TAP_MS, more),
    hold: (want, ms = 1400, more) => press(want, ms, more),
    /** Touches the field and types on the phone's own keyboard. */
    async type(want, text, more) {
      const fresh = (await see(want, { box: true, ...more })).value === '';
      for (let go = 1; ; go++) {
        await press(want, TAP_MS, { box: true, ...more });
        await wait(600);
        await device.type(text);
        await wait(300);
        const { value } = await see(want, { box: true, ...more });
        // On a busy machine the phone may still be on its way to the field, and the letters go nowhere.
        if (value !== '' || !fresh || go === 2) return value;
        say(`"${want}" stayed empty, typed once more`);
      }
    },
    keys: (text) => device.type(text),
    hideKeys: () => device.hideKeys(),
    /** A finger from one place to another, in parts of the page's visible height and width. */
    async swipe([x1, y1], [x2, y2], ms = 300) {
      const { view } = await see('\u0000');
      const at = (x, y) => onGlass({ x: view.left + view.width * x, y: view.top + view.height * y }, view);
      await device.drag(await at(x1, y1), await at(x2, y2), ms);
      await wait(600);
    },
    snap(name) {
      return path.basename(device.picture(path.join(here.out, `${kind}-${name}`)));
    },
    async go(where) {
      const to = where.startsWith('http') ? where : PUBLIC + where;
      const inTab = opened && (await js((url) => location.assign(url) ?? true, to).catch(() => false));
      if (!inTab) {
        // A link from a message or a mail: it opens a tab of its own. What comes after goes on in that tab, as by its address line.
        device.again();
        device.open(to);
        opened = true;
      }
      await wait(1500);
      for (const end = performance.now() + 60_000; ; await wait(300)) {
        const ready = await js(
          () => document.readyState === 'complete' && location.protocol === 'https:' && document.body.innerText.trim().length > 20,
        ).catch(() => false);
        if (ready) break;
        if (performance.now() > end) fail(`${where} did not open. The phone shows: ${await t.native.says(800)}`);
      }
      await js(eyes.hear);
      known = null;
    },
    /** Waits until the page says this. */
    async says(what, most = 20_000) {
      for (const end = performance.now() + most; ; await wait(250)) {
        const text = await t.text().catch(() => '');
        const m = what instanceof RegExp ? what.exec(text)?.[0] : text.includes(what) && what;
        if (m) return m;
        if (performance.now() > end) fail(`the page doesn't say ${what}: ${text.slice(0, 900)}`);
      }
    },
    away: () => device.away(),
    back: () => device.back(),
    async turn(how) {
      await device.turn(how);
      await wait(1500);
      known = null;
    },
    letters: (size) => device.letters(size),
    /** The way of somebody new through a leader's link, in parts (journey.mjs). */
    journey: async (print) => (await import('./journey.mjs')).journey(t, print),
    /** The same phone in the hands of newer files of this folder, from a pushed commit: a Mac needs ten minutes to get this far again. */
    async renewed(sha, print) {
      const { mkdirSync, writeFileSync } = await import('node:fs');
      const to = path.join(import.meta.dirname, '..', `phone-${sha.slice(0, 10)}`);
      mkdirSync(to, { recursive: true });
      for (const f of ['index.mjs', 'eyes.mjs', 'journey.mjs', `${kind}.mjs`, 'inspector.py']) {
        const r = await fetch(`https://raw.githubusercontent.com/INTAFACED/intafaced/${sha}/tooling/walk/phone/${f}`);
        writeFileSync(path.join(to, f), r.ok ? await r.text() : fail(`${f} of ${sha}: ${r.status}`));
      }
      device.end?.();
      const { who } = this;
      const fresh = await (await import(path.join(to, 'index.mjs'))).phoneOf(kind, { say: print });
      fresh.who = who;
      // The hand came in front of the browser when it woke.
      await fresh.back();
      return Object.assign(this, fresh);
    },
    who: freshTester(),
    mailedCode,
  };
  say(device.says);
  return t;
}

/** A leader with a group of their own on the partner desks beside the app, and the link they would post. */
export async function leader(name = `Night desk ${Date.now().toString(36)}`) {
  const { createRequire } = await import('node:module');
  const { room } = await import('../kit.mjs');
  const { generatePrivateKey, privateKeyToAccount } = createRequire(path.join(process.cwd(), 'services/svc-partner-desk/package.json'))(
    'viem/accounts',
  );
  const base = `http://127.0.0.1:${await room(`desks.${ZONE}`)}`;
  const wallet = privateKeyToAccount(generatePrivateKey());
  let token = null;
  const ask = async (method, at, body) => {
    const headers = {
      host: `desks.${ZONE}`,
      ...(body && { 'content-type': 'application/json' }),
      ...(token && { authorization: `Bearer ${token}` }),
    };
    const r = await fetch(base + at, { method, headers, ...(body && { body: JSON.stringify(body) }) });
    const said = await r.json();
    return r.ok ? said : fail(`the partner desks: ${r.status} ${JSON.stringify(said).slice(0, 300)}`);
  };
  const address = wallet.address.toLowerCase();
  const { nonce, message } = await ask('POST', '/v1/session/challenge', { address });
  token = (await ask('POST', '/v1/session', { nonce, signature: await wallet.signMessage({ message }) })).token;
  const desk = await ask('POST', '/v1/desks', { name, recipients: [{ address, share: 25_000 }] });
  return { name, desk, address, ask };
}
