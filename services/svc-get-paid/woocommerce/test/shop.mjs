// A real WordPress with the real WooCommerce and this plugin, on a free port of this computer, with a MySQL of its own.
// Everything lives in a folder outside the repository. Needs `php` 8.x and a MySQL 8 server program; downloads WordPress and WooCommerce.
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { watch } from 'node:fs';
import { cp, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createServer, request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const PLUGIN = fileURLToPath(new URL('../intafaced-for-woocommerce', import.meta.url));
const HOME = process.env.SHOP_DIR ?? join(tmpdir(), 'webshop-shop');
const WORKERS = 3;
const DOWNLOADS = [
  {
    file: 'wordpress-7.2.zip',
    url: 'https://downloads.wordpress.org/release/wordpress-7.2.zip',
    sha256: '1c2cc8b25bf47aedc0bf5efcdd3188280cadab326ef40f2f90f84940517889a7',
  },
  {
    file: 'woocommerce.11.4.1.zip',
    url: 'https://downloads.wordpress.org/plugin/woocommerce.11.4.1.zip',
    sha256: '6070f03b539574e8f74e1fecbe46f310f8319bdc5b75e67f2c080c1f0834b478',
  },
];

const exists = (path) =>
  stat(path).then(
    () => true,
    () => false,
  );

/** Doesn't block, so that a test can prepare other things meanwhile. */
function run(program, args, { timeout = 420_000, env = {} } = {}) {
  return new Promise((done, fail) => {
    const child = spawn(program, args, { timeout, env: { ...process.env, ...env } });
    let out = '';
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (part) => (out += part));
    const no = (why) => {
      const said = `${why} ${out}`.replace(/<style.*?<\/style>|<[^>]*>/gs, ' ').replace(/\s+/g, ' ');
      fail(new Error(`${program} failed: ${said.slice(0, 2_000)}`));
    };
    child.once('error', (err) => no(err.message));
    child.once('close', (code, signal) => (code === 0 ? done(out) : no(signal ?? `code ${code}`)));
  });
}

async function mysqlProgram() {
  const places = [
    process.env.MYSQLD,
    'C:/Program Files/MySQL/MySQL Server 8.4/bin/mysqld.exe',
    '/usr/sbin/mysqld',
    '/opt/homebrew/bin/mysqld',
  ];
  for (const place of places) if (place && (await exists(place))) return place;
  throw new Error('No MySQL server program found. Set MYSQLD to the path of mysqld (MySQL 8).');
}

/** What this computer lacks for a shop, or null. */
export async function missing() {
  try {
    const version = await run('php', ['-r', 'echo PHP_VERSION;']);
    if (!version.startsWith('8.')) return `php is version ${version}, not 8`;
    const mysql = await run(await mysqlProgram(), ['--no-defaults', '--version']);
    return / 8\.\d+\.\d+/.test(mysql) && !/MariaDB/.test(mysql) ? null : `the MySQL server program is not version 8: ${mysql.trim()}`;
  } catch (err) {
    return err.message;
  }
}

function freePort() {
  return new Promise((done, fail) => {
    const server = createServer().on('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });
}

/** Until a server that was just started says on its own output that it listens. */
function ready(child, says) {
  return new Promise((done, fail) => {
    let out = '';
    child.once('exit', (code, signal) => fail(new Error(`A server stopped (${signal ?? code}): ${out.slice(-1_000)}`)));
    child.stderr.setEncoding('utf8').on('data', (part) => {
      out = (out + part).slice(-20_000);
      if (says.test(out)) done();
    });
  });
}
/** Until `test` is true. It is asked again whenever something changes in the folder. */
function sees(folder, test) {
  return new Promise((done, fail) => {
    const look = () => test().then((yes) => yes && done(), fail);
    const eyes = watch(folder, look).on('error', fail);
    const late = AbortSignal.timeout(60_000);
    late.addEventListener('abort', () => fail(new Error('the shop never got that far')));
    look();
    done = ((finish) => () => (eyes.close(), finish()))(done);
  });
}

/** Downloads once, checks, unpacks once. */
async function files() {
  const downloads = join(HOME, 'downloads');
  const tree = join(HOME, 'wordpress-7.2-woocommerce-11.4.1');
  if (await exists(tree)) return tree;
  await mkdir(downloads, { recursive: true });
  for (const d of DOWNLOADS) {
    const path = join(downloads, d.file);
    if (!(await exists(path))) {
      const response = await fetch(d.url, { signal: AbortSignal.timeout(300_000) });
      if (!response.ok) throw new Error(`${d.url} answered ${response.status}`);
      await writeFile(path, Buffer.from(await response.arrayBuffer()));
    }
    const got = createHash('sha256')
      .update(await readFile(path))
      .digest('hex');
    if (got !== d.sha256) throw new Error(`${path} is not the file we expect. Delete it and try again.`);
  }
  const fresh = `${tree}-${process.pid}`;
  const unzip = '$z = new ZipArchive; if (true !== $z->open($argv[1]) || !$z->extractTo($argv[2])) exit(1);';
  await run('php', ['-r', unzip, '--', join(downloads, DOWNLOADS[0].file), fresh]);
  await run('php', ['-r', unzip, '--', join(downloads, DOWNLOADS[1].file), join(fresh, 'wordpress/wp-content/plugins')]);
  await rename(join(fresh, 'wordpress'), tree);
  await rm(fresh, { recursive: true, force: true });
  return tree;
}

/**
 * `change` edits the copy of the plugin in the shop, to see whether the checks notice a broken one. `app`: `{ host, door }`, where an app with
 * a name that leads nowhere stands on this machine (tooling/walk).
 */
export async function startShop({ change, port: wanted, app } = {}) {
  const tree = await files();
  const folder = join(HOME, `run-${process.pid}-${Date.now()}`);
  const data = join(folder, 'mysql');
  await mkdir(folder, { recursive: true });
  const children = new Set();
  let stopping = false;
  let proxy;

  const plugin = join(tree, 'wp-content/plugins/intafaced-for-woocommerce');
  await rm(plugin, { recursive: true, force: true });
  await cp(PLUGIN, plugin, { recursive: true });
  if (change)
    for (const file of ['store.php', 'effects.php', 'orders.php', 'hooks.php']) {
      const path = join(plugin, 'includes', file);
      await writeFile(path, change(file, await readFile(path, 'utf8')));
    }
  await mkdir(join(tree, 'wp-content/mu-plugins'), { recursive: true });
  await cp(join(HERE, 'shop-side/mu-plugin.php'), join(tree, 'wp-content/mu-plugins/test-only.php'));
  await cp(join(HERE, 'shop-side/wp-config.php'), join(tree, 'wp-config.php'));

  async function stop() {
    stopping = true;
    proxy?.closeAllConnections();
    proxy?.close();
    await Promise.all(
      [...children].map(
        (child) =>
          new Promise((done) => {
            if (child.exitCode !== null || child.signalCode !== null) return done();
            child.once('exit', done);
            child.kill();
          }),
      ),
    );
    await rm(folder, { recursive: true, force: true, maxRetries: 10 });
  }
  const start = (program, args, env = {}) => {
    const child = spawn(program, args, { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, ...env } });
    children.add(child);
    child.once('exit', () => children.delete(child));
    child.once('error', () => children.delete(child));
    return child;
  };
  process.once('exit', () => children.forEach((child) => child.kill()));

  try {
    const mysqld = await mysqlProgram();
    const base = ['--no-defaults', `--datadir=${data}`, '--innodb-redo-log-capacity=8M'];
    await run(mysqld, [...base, '--initialize-insecure']);
    const dbPort = await freePort();
    const small = [
      '--innodb-buffer-pool-size=64M',
      '--performance-schema=OFF',
      '--mysqlx=OFF',
      `--socket=${join(folder, 'mysql.sock')}`,
      '--skip-log-bin',
      '--innodb-flush-log-at-trx-commit=2',
    ];
    // Two seconds instead of fifty, so that a test can see WooCommerce lose a change to a lock.
    const db = start(mysqld, [...base, ...small, '--innodb-lock-wait-timeout=2', '--bind-address=127.0.0.1', `--port=${dbPort}`]);
    await ready(db, /ready for connections/);

    const port = wanted ?? (await freePort());
    const url = wanted ? `http://127.0.0.1:${port}` : `http://localhost:${port}`;
    const token = randomBytes(16).toString('hex');
    const env = {
      SHOP_DB: `127.0.0.1:${dbPort}`,
      SHOP_URL: url,
      SHOP_TOKEN: token,
      SHOP_FOLDER: folder,
      SHOP_APP_HOST: app?.host ?? '',
      SHOP_APP_DOOR: app?.door ?? '',
    };
    const php = [
      '-d',
      'memory_limit=256M',
      '-d',
      'max_execution_time=400',
      '-d',
      'display_errors=0',
      '-d',
      'log_errors=1',
      '-d',
      `error_log=${join(folder, 'php.log')}`,
    ];
    await run('php', [...php, join(HERE, 'shop-side/install.php'), tree], { env });

    // PHP's own server does one request at a time, so there are several behind one address. Each request has a process to itself, and
    // killing it kills nothing else.
    const workers = [];
    const hire = async (i) => {
      const workerPort = await freePort();
      // No compile cache on disk and no JIT: with either, PHP 8.3 crashes under WooCommerce.
      const cache = ['-d', 'opcache.enable=1', '-d', 'opcache.memory_consumption=128', '-d', 'opcache.jit_buffer_size=0'];
      const child = start('php', [...php, ...cache, '-S', `127.0.0.1:${workerPort}`, '-t', tree, join(HERE, 'shop-side/router.php')], env);
      child.once('exit', (code, signal) => {
        // A trap ends its process with SIGKILL. Anything else is a fault.
        if (!stopping && signal !== 'SIGKILL') console.error(`PHP stopped by itself (${signal ?? code})`);
        if (!stopping) hire(i).then(next, (err) => console.error(err.message));
      });
      await ready(child, /Development Server .* started/);
      workers[i] = { port: workerPort, busy: false };
    };
    const queue = [];
    const next = () => {
      const worker = workers.find((w) => w && !w.busy);
      const job = worker && queue.shift();
      if (!job) return;
      worker.busy = true;
      job(worker);
      next();
    };
    await Promise.all(Array.from({ length: WORKERS }, (_, i) => hire(i)));
    proxy = createServer(async (request, response) => {
      const parts = [];
      for await (const part of request) parts.push(part);
      queue.push((worker) => {
        const over = (alive) => {
          const at = workers.indexOf(worker);
          if (alive) worker.busy = false;
          else if (at >= 0) workers[at] = undefined; // It was killed; another one is hired.
          next();
        };
        const headers = { ...request.headers, connection: 'close' };
        const onward = httpRequest(
          { host: '127.0.0.1', port: worker.port, method: request.method, path: request.url, headers },
          (answer) => {
            // WordPress still saves the customer's cart after the last byte, so the answer waits until PHP has closed the connection.
            const body = [];
            answer.on('data', (part) => body.push(part));
            onward.once('close', () => {
              if (!answer.complete) response.writeHead(502);
              else response.writeHead(answer.statusCode, answer.headers);
              response.end(answer.complete ? Buffer.concat(body) : 'the process died');
              over(answer.complete);
            });
          },
        );
        onward.once('error', () => {
          if (onward.res) return; // Handled above.
          response.writeHead(502);
          response.end('the process died');
          over(false);
        });
        onward.end(Buffer.concat(parts));
      });
      next();
    });
    await new Promise((done) => proxy.listen(port, '127.0.0.1', done));

    /** One of the test-only operations in shop-side/mu-plugin.php. */
    const inside = async (op, args = {}) => {
      const response = await fetch(`${url}/wp-json/shop-test/v1/${op}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-token': token },
        body: JSON.stringify(args),
        signal: AbortSignal.timeout(300_000),
      });
      const text = await response.text();
      if (!response.ok) throw new Error(`${op} answered ${response.status}: ${text.slice(0, 500)}`);
      return JSON.parse(text);
    };
    return {
      url,
      folder,
      inside,
      sees: (test) => sees(folder, test),
      stop,
      log: () => readFile(join(folder, 'php.log'), 'utf8').catch(() => ''),
    };
  } catch (err) {
    const log = await readFile(join(folder, 'php.log'), 'utf8').catch(() => '');
    await stop();
    throw new Error(`${err.message}\n${log.slice(-2_000)}`, { cause: err });
  }
}

/** A browser, as far as a shop needs one: it keeps cookies and doesn't follow redirects by itself. */
export function browser(shop) {
  const cookies = new Map();
  return async (path, options = {}) => {
    const response = await fetch(path.startsWith('http') ? path : shop.url + path, {
      redirect: 'manual',
      signal: AbortSignal.timeout(300_000),
      ...options,
      headers: { cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; '), ...options.headers },
    });
    for (const line of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line);
      if (/expires=Thu, 01.Jan.1970|max-age=0/i.test(line)) cookies.delete(name);
      else cookies.set(name, value);
    }
    return response;
  };
}
const form = (fields) => ({
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(fields).toString(),
});
const words = (html) =>
  html
    .replace(/<[^>]*>/g, ' ')
    .replaceAll('&#8217;', '’')
    .replaceAll('&quot;', '"')
    .replaceAll('&#039;', "'")
    .replace(/\s+/g, ' ')
    .trim();

export async function signInAsOwner(shop) {
  const go = browser(shop);
  await go('/wp-login.php');
  const response = await go('/wp-login.php', form({ log: 'owner', pwd: 'test-only-password', testcookie: '1' }));
  if (response.status !== 302) throw new Error(`could not sign in: ${response.status}`);
  return go;
}

/** Fills in the real settings page and saves it. Gives what the page then says, and its HTML. */
export async function configureGateway(shop, { address, wallet, key = '', minutes = 60, enabled = true }) {
  const go = await signInAsOwner(shop);
  const page = '/wp-admin/admin.php?page=wc-settings&tab=checkout&section=intafaced';
  const before = await (await go(page)).text();
  const nonce = /name="_wpnonce" value="([^"]+)"/.exec(before)?.[1];
  if (!nonce) throw new Error(`the settings page did not load: ${words(before).slice(0, 300)}`);
  const field = (name) => `woocommerce_intafaced_${name}`;
  const saved = await go(
    page,
    form({
      ...(enabled ? { [field('enabled')]: '1' } : {}),
      [field('address')]: address,
      [field('wallet')]: wallet,
      [field('key')]: key,
      [field('minutes')]: String(minutes),
      _wpnonce: nonce,
      save: 'Save changes',
    }),
  );
  const html = await saved.text();
  const messages = [...html.matchAll(/<div[^>]*class="(updated|error)[^"]*"[^>]*>(.*?)<\/div>/gs)].map((m) => `${m[1]}: ${words(m[2])}`);
  return { messages, html };
}

export const addProduct = (shop, { name = 'Mug', price = '19.90', stock = 100 } = {}) =>
  shop.inside('add_product', { name, price, stock }).then((r) => r.id);

const BUYER = {
  first_name: 'Test',
  last_name: 'Buyer',
  address_1: '1 Test Street',
  city: 'New York',
  state: 'NY',
  postcode: '10001',
  country: 'US',
  email: 'buyer@example.com',
  phone: '',
};

/** A browser with the product in its cart, and what the Store API wants to see with every request. */
export async function fillCart(shop, productId, quantity = 1) {
  const go = browser(shop);
  const nonce = (await go('/wp-json/wc/store/v1/cart')).headers.get('nonce');
  const send = (path, body) =>
    go(`/wp-json/wc/store/v1/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', nonce },
      body: JSON.stringify(body),
    });
  const added = await send('cart/add-item', { id: productId, quantity });
  if (added.status !== 201) throw new Error(`the cart refused: ${await added.text()}`);
  return { go, send };
}

/**
 * Buys as the block checkout does. Gives `{ status, orderId, orderKey, redirect, error }`. With `cart` from `fillCart` the same buyer can
 * press the button again.
 */
export async function placeBlockOrder(shop, productId, { quantity = 1, cart } = {}) {
  const { send } = cart ?? (await fillCart(shop, productId, quantity));
  const response = await send('checkout', { billing_address: BUYER, payment_method: 'intafaced', payment_data: [] });
  const answer = await response.json();
  return {
    status: response.status,
    orderId: answer.order_id ?? answer.data?.order_id,
    orderKey: answer.order_key,
    redirect: answer.payment_result?.redirect_url,
    error: answer.message,
  };
}

/** Pays an order that already exists, as the block "pay for order" page does. */
export async function payAgain(shop, orderId, orderKey) {
  const go = browser(shop);
  const nonce = (await go('/wp-json/wc/store/v1/cart')).headers.get('nonce');
  const response = await go(`/wp-json/wc/store/v1/checkout/${orderId}?key=${orderKey}&billing_email=${encodeURIComponent(BUYER.email)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', nonce },
    body: JSON.stringify({
      key: orderKey,
      billing_email: BUYER.email,
      billing_address: BUYER,
      payment_method: 'intafaced',
      payment_data: [],
    }),
  });
  const answer = await response.json();
  return { status: response.status, redirect: answer.payment_result?.redirect_url, error: answer.message };
}

/** Buys through the classic checkout form. */
export async function placeClassicOrder(shop, productId, { quantity = 1 } = {}) {
  const go = browser(shop);
  await go(`/?add-to-cart=${productId}&quantity=${quantity}`);
  const page = await (await go('/classic-checkout/')).text();
  const nonce = /name="woocommerce-process-checkout-nonce" value="([^"]+)"/.exec(page)?.[1];
  if (!nonce) throw new Error(`the classic checkout did not load: ${words(page).slice(0, 300)}`);
  const billing = Object.fromEntries(Object.entries(BUYER).map(([k, v]) => [`billing_${k}`, v]));
  const response = await go(
    '/?wc-ajax=checkout',
    form({ ...billing, payment_method: 'intafaced', 'woocommerce-process-checkout-nonce': nonce }),
  );
  const answer = await response.json();
  return {
    result: answer.result,
    orderId: answer.order_id,
    redirect: answer.redirect,
    error: answer.messages && words(answer.messages),
    page,
  };
}

/** What WooCommerce itself says: status, total, paid date, notes, refunds, whether stock was taken. */
export const readOrder = (shop, orderId) => shop.inside('order', { id: orderId });
export const readStock = (shop, productId) => shop.inside('stock', { id: productId }).then((r) => r.stock);
