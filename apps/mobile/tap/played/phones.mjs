// Two Android phones on one computer, for a walk (tooling/walk): the customer's with its browser and the shop's with the till app. The apps are the
// files that somebody installs. Their address leads to this computer alone, and only the radio between them is played.
import { execFile, execFileSync, spawn } from 'node:child_process';
import { X509Certificate, createHash } from 'node:crypto';
import { mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

export const HOST = 'beta.intafaced.com';
export const ORIGIN = `https://${HOST}`;
const SDK = process.env.ANDROID_HOME;
const ADB = path.join(SDK, 'platform-tools/adb');
const IMAGE = 'system-images;android-35;google_apis;x86_64';
const DIR = path.join(os.tmpdir(), 'two-phones');
const app = (file) => import(pathToFileURL(path.resolve(file)).href);
export const until = async (what, ask, ms = 30_000) => {
  let last;
  for (const end = Date.now() + ms; Date.now() < end; await wait(150)) {
    const got = await Promise.resolve()
      .then(ask)
      .catch((e) => void (last = e));
    if (got) return got;
  }
  throw new Error(`${what}: not within ${ms / 1000} s${last ? `, ${last.message}` : ''}`);
};

/**
 * Stands on this computer where the beta's front door stands, under its name. The phones are told that the name leads here. `cut` is set by whoever
 * plays a bad line: for a request it says 'before' (it never arrives), 'after' (it arrives, and its answer gets
 * lost), 'twice' (it arrives two times at once) or 'kept' (`again()` sends it once more), or nothing.
 */
export async function door(upstream) {
  mkdirSync(DIR, { recursive: true });
  const [key, cert] = ['key.pem', 'cert.pem'].map((name) => path.join(DIR, name));
  const made = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '2', '-keyout', key, '-out', cert];
  execFileSync('openssl', ['req', '-x509', ...made, '-subj', `/CN=${HOST}`, '-addext', `subjectAltName=DNS:${HOST}`], { stdio: 'ignore' });
  const { appRequestHeaders } = await app('tooling/beta/beta-front.mjs');
  const site = { upstreamHost: `localhost:${upstream}`, upstreamOrigin: `http://localhost:${upstream}` };
  const headers = (req, upgrade) => appRequestHeaders(req.headers, { upgrade, peer: req.socket.remoteAddress, site, publicOrigin: ORIGIN });
  const it = { cut: () => null };
  const server = https.createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
    const cut = it.cut(req);
    if (cut === 'before') return void req.socket.destroy();
    const ask = { host: '127.0.0.1', port: upstream, method: req.method, path: req.url, headers: headers(req, false) };
    const up = http.request(ask, (from) => {
      if (cut === 'after') return void from.resume().on('end', () => res.destroy());
      res.writeHead(from.statusCode, from.headers);
      from.pipe(res);
    });
    up.on('error', () => (res.headersSent ? res.destroy() : res.writeHead(502).end()));
    res.on('close', () => up.destroy());
    req.pipe(up);
    if (!cut) return;
    // The same words, to the letter, that somebody who listened in could send again.
    const body = [];
    req.on('data', (part) => body.push(part));
    it.again = () =>
      new Promise((yes, no) => {
        const twin = http.request(ask, async (from) => {
          const said = [];
          for await (const part of from) said.push(part);
          yes(`${from.statusCode} ${/"code":"([^"]+)"/.exec(Buffer.concat(said))?.[1] ?? ''}`.trim());
        });
        twin.on('error', no).end(Buffer.concat(body));
      });
    if (cut === 'twice') req.on('end', () => it.again().catch(() => {}));
  });
  server.on('upgrade', (req, socket, head) => {
    const up = net.connect(upstream, '127.0.0.1', () => {
      const lines = Object.entries(headers(req, true)).flatMap(([name, value]) => [].concat(value).map((one) => `${name}: ${one}`));
      up.write(`${[`${req.method} ${req.url} HTTP/1.1`, ...lines].join('\r\n')}\r\n\r\n`);
      if (head.length) up.write(head);
      up.pipe(socket).pipe(up);
    });
    for (const [a, b] of [
      [up, socket],
      [socket, up],
    ])
      a.on('error', () => b.destroy()).on('close', () => b.destroy());
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const spki = new X509Certificate(readFileSync(cert)).publicKey.export({ type: 'spki', format: 'der' });
  return Object.assign(it, {
    port: server.address().port,
    spki: createHash('sha256').update(spki).digest('base64'),
    close: () => server.close(),
  });
}

/** Starts one phone. `name` is also its name in every picture. */
export async function phone(name, port, { lead, spki }) {
  const serial = `emulator-${port}`;
  const adb = (...args) =>
    promisify(execFile)(ADB, ['-s', serial, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 }).then((r) => r.stdout.trim());
  const shell = (command) => adb('shell', command);
  const home = path.join(DIR, 'avd');
  const env = { ...process.env, ANDROID_AVD_HOME: home };
  mkdirSync(home, { recursive: true });
  const avd = path.join(SDK, 'cmdline-tools/latest/bin/avdmanager');
  execFileSync(avd, ['create', 'avd', '--force', '-n', name, '-k', IMAGE, '-d', 'pixel_6'], {
    env: { ...env, JAVA_HOME: process.env.JAVA_HOME_17_X64 },
    input: 'no\n',
    stdio: ['pipe', 'ignore', 'inherit'],
  });
  const log = openSync(path.join(DIR, `${name}.log`), 'w');
  const args = ['-avd', name, '-port', String(port), '-no-window', '-no-audio', '-no-boot-anim', '-no-snapshot', '-no-metrics'];
  const size = ['-gpu', 'swangle', '-skin', '720x1520', '-dpi-device', '320', '-memory', '2560', '-cores', '2'];
  spawn(path.join(SDK, 'emulator/emulator'), [...args, ...size], { env, detached: true, stdio: ['ignore', log, log] }).unref();
  await until(`${name} starts`, async () => (await shell('getprop sys.boot_completed')) === '1', 240_000);
  await until(`${name} answers as root`, async () => (await shell('id -u')) === '0' || (await adb('root'), false), 60_000);
  // Both the browser and the till's own window take this line: the beta's name leads to this computer, whose certificate they know by its key.
  const flags = [
    '--disable-fre',
    '--no-first-run',
    '--no-default-browser-check',
    `--host-resolver-rules="MAP ${HOST}:443 10.0.2.2:${lead}, MAP *.cloudflareaccess.com 127.0.0.1:1"`,
    `--ignore-certificate-errors-spki-list=${spki}`,
  ].join(' ');
  const file = path.join(DIR, 'flags');
  for (const who of ['chrome', 'webview']) {
    writeFileSync(file, `_ ${flags}\n`);
    await adb('push', file, `/data/local/tmp/${who}-command-line`);
    await shell(`chmod 644 /data/local/tmp/${who}-command-line`);
  }
  await shell(
    'settings put global window_animation_scale 0; settings put global transition_animation_scale 0; settings put global animator_duration_scale 0; settings put system screen_off_timeout 1800000',
  );
  const line = async (socket) => Number(await adb('forward', 'tcp:0', `localabstract:${socket}`));
  /** Where a button of an app's own screen stands. */
  const button = (words) =>
    until(`"${words}" on the screen`, async () => {
      await shell('uiautomator dump /sdcard/screen.xml');
      const spot = new RegExp(`text="${words}"[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"`);
      const found = spot.exec(await shell('cat /sdcard/screen.xml'));
      return found && [(Number(found[1]) + Number(found[3])) / 2, (Number(found[2]) + Number(found[4])) / 2];
    });
  return { name, serial, adb, shell, line, button, snap: (to) => shot(serial, to) };
}
function shot(serial, to) {
  writeFileSync(to, execFileSync(ADB, ['-s', serial, 'exec-out', 'screencap', '-p'], { maxBuffer: 1 << 27 }));
  return to;
}

/** One open page on a phone, pressed with a finger where it stands. */
export class Page {
  static async open(port, fits, { credentials } = {}) {
    const target = await until(
      'the page is there',
      async () => {
        const all = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
        const found = all.find((one) => one.type === 'page' && fits(one.url, one.id));
        if (!found) throw new Error(`there are ${all.map((one) => one.url).join(' ') || 'no pages'}`);
        return found;
      },
      90_000,
    );
    const page = new Page();
    page.id = target.id;
    page.socket = new WebSocket(target.webSocketDebuggerUrl.replace(/localhost|127\.0\.0\.1(:\d+)?/, `127.0.0.1:${port}`));
    page.waiting = new Map();
    page.next = 0;
    page.socket.onmessage = ({ data }) => {
      const { id, result, error } = JSON.parse(data);
      const on = page.waiting.get(id);
      page.waiting.delete(id);
      if (error) on?.no(new Error(error.message));
      else on?.yes(result);
    };
    await new Promise((yes, no) => Object.assign(page.socket, { onopen: yes, onerror: () => no(new Error('no line to the page')) }));
    if (credentials) await page.passkey(credentials);
    return page;
  }
  send(method, params = {}) {
    const id = ++this.next;
    return new Promise((yes, no) => {
      const late = setTimeout(() => no(new Error(`${method} has no answer`)), 20_000);
      const end = (then) => (value) => (clearTimeout(late), then(value));
      this.waiting.set(id, { yes: end(yes), no: end(no) });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async run(code, ...args) {
    const expression = `(${code})(...${JSON.stringify(args)})`;
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }
  text() {
    return this.run(() => document.body.innerText.replace(/\s+/g, ' ').trim());
  }
  says(words, ms) {
    return until(`"${words}"`, async () => (await this.text()).includes(words), ms).catch(async (e) => {
      throw new Error(`${e.message}. It says: ${(await this.text().catch(() => '')).slice(0, 500)}`);
    });
  }
  async go(to) {
    await this.send('Page.navigate', { url: to });
  }
  /** Where a button or a field of this name stands, in the middle of what can be seen of it. */
  at(name) {
    return until(`"${name}" to press`, () =>
      this.run((wanted) => {
        const seen = [...document.querySelectorAll('button, a[href], input, select, [role=button], [role=radio], label')].filter((e) =>
          e.checkVisibility(),
        );
        const names = (e) => [e.ariaLabel, e.labels?.[0]?.innerText, e.innerText, e.placeholder].map((x) => x?.replace(/\s+/g, ' ').trim());
        // Another one of the same name may lie under a sheet, where no finger gets to it.
        for (const one of seen.filter((e) => names(e).includes(wanted) && !e.disabled && e.ariaDisabled !== 'true')) {
          one.scrollIntoView({ block: 'center' });
          const box = one.getBoundingClientRect();
          const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
          const top = document.elementFromPoint(at.x, at.y);
          if (top && (one.contains(top) || top.contains(one))) {
            window.aim = one;
            return at;
          }
        }
        return null;
      }, name),
    );
  }
  async press(name, ms = 60) {
    for (let tries = 1; ; tries += 1) {
      // As long as it still moves, as with a keyboard that goes away, nobody presses it.
      let at = await this.at(name);
      for (let before = null; before?.x !== at.x || before.y !== at.y; at = await this.at(name)) {
        before = at;
        await wait(250);
      }
      // A finger that came down beside it is put down again. One that met it never is.
      await this.run(
        (kind) => {
          window.met = false;
          const aim = window.aim;
          addEventListener(kind, (e) => (window.met ||= aim.contains(e.target)), { capture: true, once: true });
        },
        ms > 500 ? 'pointerdown' : 'click',
      );
      await this.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
      await wait(ms);
      await this.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      // A page that has gone on no longer knows, and it went on because it was pressed.
      const met = () => this.run(() => window.met !== false).catch(() => true);
      if (await until('a press', met, 3_000).catch(() => false)) return;
      if (tries === 5) throw new Error(`"${name}" stands there, and no press meets it`);
    }
  }
  async fill(name, value) {
    await this.at(name);
    await this.run((wanted) => {
      const names = (e) => [e.ariaLabel, e.labels?.[0]?.innerText, e.placeholder].map((x) => x?.replace(/\s+/g, ' ').trim());
      const one = [...document.querySelectorAll('input')].find((e) => e.checkVisibility() && names(e).includes(wanted));
      one.focus();
      one.select();
    }, name);
    await this.send('Input.insertText', { text: value });
  }
  /** The person's passkey, which a phone would ask their finger for. */
  async passkey(credentials) {
    await this.send('WebAuthn.enable');
    const options = { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true };
    const made = await this.send('WebAuthn.addVirtualAuthenticator', { options: { ...options, automaticPresenceSimulation: true } });
    this.authenticatorId = made.authenticatorId;
    for (const credential of credentials) await this.send('WebAuthn.addCredential', { authenticatorId: made.authenticatorId, credential });
  }
  async passkeys() {
    return (await this.send('WebAuthn.getCredentials', { authenticatorId: this.authenticatorId })).credentials;
  }
  close() {
    this.socket.close();
  }
  /** Closes the page on the phone too, as a person does with its cross. */
  async shut() {
    await this.send('Page.close').catch(() => {});
    this.close();
  }
}

/**
 * Holds the two phones together. Each command of the customer's app goes to the till's app, and its answer back. `through`: after so many the phones come
 * apart. Gives back what was said, and what the customer's app did with it.
 */
export async function hold(pay, till, { through = Infinity } = {}) {
  const [here, there] = await Promise.all([pay, till].map((port) => connect(port)));
  const answers = createInterface({ input: there })[Symbol.asyncIterator]();
  const said = [];
  try {
    for await (const line of createInterface({ input: here })) {
      if (line.startsWith('=')) return { said, did: line.slice(1) };
      if (said.length >= through) return { said, did: 'apart' };
      there.write(`${line}\n`);
      const { value } = await answers.next();
      said.push([line, value]);
      here.write(`${value}\n`);
    }
    return { said, did: 'apart' };
  } finally {
    here.destroy();
    there.destroy();
  }
}
const connect = (port) =>
  new Promise((yes, no) => {
    const socket = net.connect(port, '127.0.0.1', () => yes(socket));
    socket.on('error', no);
  });
