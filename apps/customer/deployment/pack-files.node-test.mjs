// The launch server sends the packed files that lie beside the built ones. It runs after the build, on a real nginx and the files that would be deployed.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { DIST, firstNames } from './first-files.mjs';
import { FOLDERS, packFiles } from './pack-files.mjs';
import { installSnippets, securityHeaders } from './render-security-headers.mjs';

const customer = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const NGINX = process.env.NGINX_BINARY || 'nginx';
/** Brotli takes a seventh off what gzip sends. How heavy a page may be at all stands in first-files.json. */
const BROTLI_AT_MOST = 0.88;
const words = (n) => Array.from({ length: n }, (_, i) => `var a${i * 7919}=${i ** 3};`).join('');
const temporary = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pack-files-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('it packs what the three folders hold, keeps the time, and writes nothing that is no smaller', async (t) => {
  const dist = temporary(t);
  for (const folder of [...FOLDERS, 'voice', 'assets/deep']) fs.mkdirSync(path.join(dist, folder), { recursive: true });
  const texts = {
    'assets/a.js': words(300),
    'assets/deep/a.css': words(300),
    'coins/a.svg': words(300),
    'brand/a.json': words(300),
    'assets/small.js': 'x'.repeat(1023),
    'assets/font.woff2': words(300),
    'voice/worker.js': words(300),
    'root.js': words(300),
  };
  for (const [name, text] of Object.entries(texts)) fs.writeFileSync(path.join(dist, name), text);
  // letters by chance: no packer makes them smaller than a byte each
  fs.writeFileSync(
    path.join(dist, 'assets/chance.js'),
    Buffer.from(Array.from({ length: 2000 }, (_, i) => (i * i * 31 + (i >> 3) * 97) & 255)),
  );
  const before = new Date('2026-01-02T03:04:05Z');
  fs.utimesSync(path.join(dist, 'assets/a.js'), before, before);

  await packFiles(dist);
  const all = fs.readdirSync(dist, { recursive: true }).map(String);
  const packed = all.filter((name) => /\.(br|gz)$/.test(name) && !name.includes('chance'));
  assert.deepEqual(
    packed.sort(),
    ['assets/a.js', 'assets/deep/a.css', 'brand/a.json', 'coins/a.svg'].flatMap((name) => [`${name}.br`, `${name}.gz`]),
  );
  for (const name of all.filter((one) => /\.(br|gz)$/.test(one))) {
    const bytes = fs.readFileSync(path.join(dist, name));
    const plain = fs.readFileSync(path.join(dist, name.slice(0, -3)));
    assert.ok(bytes.length < plain.length, `${name} is smaller`);
    assert.ok((name.endsWith('.br') ? zlib.brotliDecompressSync : zlib.gunzipSync)(bytes).equals(plain), name);
  }
  assert.equal(fs.statSync(path.join(dist, 'assets/a.js.br')).mtimeMs, before.getTime());
});

test('the image packs the files after it built them', () => {
  const dockerfile = fs.readFileSync(path.join(customer, 'Dockerfile'), 'utf8');
  assert.match(dockerfile, /customer build:image \\\n\s+&& node apps\/customer\/deployment\/pack-files\.mjs apps\/customer\/dist\n/);
});

/** All are held until the last one is known. Asked for one after the other, the same port can come twice, and then one server answers for two. */
const freePorts = async (count) => {
  const probes = Array.from({ length: count }, () => net.createServer());
  await Promise.all(probes.map((probe) => new Promise((resolve, reject) => probe.once('error', reject).listen(0, '127.0.0.1', resolve))));
  const ports = probes.map((probe) => probe.address().port);
  await Promise.all(probes.map((probe) => new Promise((resolve) => probe.close(resolve))));
  return ports;
};

/** The shipped nginx.conf on the built files, and beside it a server that packs for every visitor, as the launch server did before. */
async function serve(t) {
  const temp = temporary(t);
  const root = path.join(temp, 'html');
  fs.cpSync(DIST, root, { recursive: true, filter: (from) => !/\.(br|gz)$/.test(from) });
  fs.writeFileSync(path.join(root, 'assets/small.js'), 'let a;');
  fs.writeFileSync(path.join(root, 'assets/data.json'), JSON.stringify(Array.from({ length: 900 }, (_, i) => ({ i }))));
  await packFiles(root);
  installSnippets(path.join(temp, 'snippets'));
  const [port, other, old] = await freePorts(3);
  const conf = fs
    .readFileSync(path.join(customer, 'nginx.conf'), 'utf8')
    .replaceAll('/etc/nginx/snippets/', `${path.join(temp, 'snippets')}/`)
    .replace('/etc/nginx/countries/*.conf', fileURLToPath(new URL('../caller-country.conf', import.meta.url)))
    .replace('/usr/share/nginx/html', root)
    .replaceAll('/var/log/nginx/', `${temp}/`)
    .replaceAll('svc-edge:4000', '127.0.0.1:1')
    .replaceAll('svc-ws:4014', '127.0.0.1:1')
    .replaceAll('listen 80;', `listen 127.0.0.1:${port};`)
    .replaceAll('listen [::]:80;', `listen 127.0.0.1:${other};`);
  const file = path.join(temp, 'nginx.conf');
  const own = ['client_body', 'proxy', 'fastcgi', 'uwsgi', 'scgi'].map((name) => `${name}_temp_path ${temp}/${name};`).join('\n');
  fs.writeFileSync(
    file,
    `daemon off;\n${process.getuid() === 0 ? 'user root;\n' : ''}pid ${temp}/nginx.pid;\nerror_log ${temp}/error.log;\nevents {}
http {\naccess_log off;\nsendfile on;\ninclude /etc/nginx/mime.types;\ndefault_type application/octet-stream;\n${own}\n${conf}
server { listen 127.0.0.1:${old}; root ${root}; gzip on; gzip_comp_level 6; gzip_min_length 1024;
  gzip_types text/css application/javascript application/json image/svg+xml; }\n}\n`,
  );
  const running = spawn(NGINX, ['-p', temp, '-c', file], { stdio: ['ignore', 'ignore', 'pipe'] });
  let said = '';
  running.stderr.on('data', (chunk) => (said += chunk));
  const gone = new Promise((resolve) => running.once('close', resolve));
  const agent = new http.Agent({ keepAlive: true });
  t.after(async () => {
    agent.destroy();
    running.kill('SIGTERM');
    await gone;
  });
  const ask = (name, { headers = {}, method = 'GET', before = false } = {}) =>
    new Promise((resolve, reject) => {
      http
        .request({ host: '127.0.0.1', port: before ? old : port, path: name, method, headers, agent }, (res) => {
          const parts = [];
          res.on('data', (part) => parts.push(part));
          res.on('error', reject);
          res.on('end', () => {
            // every header that came, so one said twice is seen
            const heads = {};
            for (let i = 0; i < res.rawHeaders.length; i += 2) (heads[res.rawHeaders[i].toLowerCase()] ??= []).push(res.rawHeaders[i + 1]);
            resolve({ status: res.statusCode, heads, body: Buffer.concat(parts) });
          });
        })
        .on('error', reject)
        .end();
    });
  for (let tries = 0; ; tries++) {
    try {
      await ask('/assets/small.js');
      break;
    } catch (error) {
      if (tries > 200 || running.exitCode !== null) throw new Error(`nginx did not start: ${said}`, { cause: error });
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  return { root, ask, log: () => ['access.log', 'error.log'].map((name) => fs.readFileSync(path.join(temp, name), 'utf8')).join('') };
}

const TYPES = {
  js: 'application/javascript',
  css: 'text/css',
  svg: 'image/svg+xml',
  json: 'application/json',
  woff2: 'font/woff2',
  png: 'image/png',
  webp: 'image/webp',
};
const CACHE = { assets: 'public, max-age=31536000, immutable', brand: 'public, max-age=3600', coins: 'public, max-age=86400' };
const WAYS = [
  ['br, gzip', ['br', 'gz']],
  ['gzip, deflate, br;q=0.9, zstd', ['br', 'gz']],
  ['gzip', ['gz']],
  [undefined, []],
  ['br;q=0', []],
  ['br;q=0.000, gzip', ['gz']],
  ['brotli, xbr', []],
];
const SAID = { br: 'br', gz: 'gzip' };
const unpack = { br: zlib.brotliDecompressSync, gz: zlib.gunzipSync };

// Keeps: this holds too when the service behind it is away.
test('the log of nginx says which part of the site was called, and nothing of the rest', async (t) => {
  if (spawnSync(NGINX, ['-v']).error) return t.skip('nginx is not installed');
  const { ask, log } = await serve(t);
  assert.equal((await ask('/api/a/b?token=planted')).status, 502);
  await ask('/pay/planted');
  await ask('/planted7');
  for (let tries = 0; !/ GET - /.test(log()) && tries < 100; tries++) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.match(log(), / GET \/api 502 .* 502 /);
  assert.match(log(), / GET \/pay /);
  assert.doesNotMatch(log(), /planted|127\.0\.0\.1/);
});

test('nginx sends each file as it lies packed, with the headers it always had', async (t) => {
  if (spawnSync(NGINX, ['-v']).error) return t.skip('nginx is not installed');
  const { root, ask } = await serve(t);
  const security = Object.entries(securityHeaders()).filter(([name]) => name !== 'Content-Security-Policy');
  const policy = /Content-Security-Policy "([^"]+)"/.exec(fs.readFileSync(path.join(root, '../snippets/security-headers.conf'), 'utf8'))[1];
  security.push(['Content-Security-Policy', policy]);
  const sound = (answer, name, status) => {
    assert.equal(answer.status, status, name);
    for (const [header, value] of security) assert.deepEqual(answer.heads[header.toLowerCase()], [value], `${name}: ${header}`);
    assert.deepEqual(answer.heads.vary, ['Accept-Encoding'], `${name}: Vary`);
    assert.deepEqual(answer.heads['cache-control'], status === 404 ? undefined : [CACHE[name.split('/')[1]]], `${name}: Cache-Control`);
  };
  const pages = firstNames(root);
  const opened = [...new Set(Object.values(pages).flat())].filter((name) => FOLDERS.includes(name.split('/')[1]));
  assert.ok(opened.length > 10, `${opened.length} files`);
  const files = fs
    .readdirSync(root, { recursive: true })
    .map((name) => `/${name}`)
    .filter((name) => FOLDERS.includes(name.split('/')[1]) && /\.\w+$/.test(name) && !/\.(br|gz)$/.test(name));
  for (const name of opened) assert.ok(files.includes(name), name);

  await t.test('every file, three times each way: the built bytes, one type, one encoding', async () => {
    for (let round = 0; round < 3; round++)
      for (const [accept, takes] of WAYS)
        for (const name of files) {
          const how = `${name} for "${accept}"`;
          const headers = accept === undefined ? {} : { 'Accept-Encoding': accept };
          const answer = await ask(name, { headers });
          sound(answer, name, 200);
          // json has no location of its own: it goes out as gzip
          const ending = takes.find((one) => !(one === 'br' && name.endsWith('.json')) && fs.existsSync(`${root}${name}.${one}`));
          assert.deepEqual(answer.heads['content-encoding'], ending && [SAID[ending]], how);
          assert.deepEqual(answer.heads['content-type'], [TYPES[name.split('.').pop()]], how);
          assert.deepEqual(answer.heads['content-length'], [String(answer.body.length)], how);
          assert.ok((ending ? unpack[ending](answer.body) : answer.body).equals(fs.readFileSync(root + name)), how);
        }
  });

  await t.test('HEAD, a second visit, a range, and a file that is not there', async () => {
    const script = opened.filter((name) => name.endsWith('.js')).sort((a, b) => fs.statSync(root + b).size - fs.statSync(root + a).size)[0];
    const picture = (folder) => files.find((name) => name.startsWith(`/${folder}/`) && fs.existsSync(`${root}${name}.br`));
    for (const name of [script, picture('brand'), picture('coins')]) {
      const tags = new Set();
      for (const [accept, ending] of [
        ['br, gzip', 'br'],
        ['gzip', 'gz'],
        ['identity', undefined],
      ]) {
        const headers = { 'Accept-Encoding': accept };
        const whole = await ask(name, { headers });
        const [tag] = whole.heads.etag;
        tags.add(tag);
        const head = await ask(name, { headers, method: 'HEAD' });
        sound(head, name, 200);
        assert.equal(head.body.length, 0);
        for (const same of ['content-encoding', 'content-type', 'content-length', 'etag'])
          assert.deepEqual(head.heads[same], whole.heads[same], `${name} HEAD: ${same}`);
        const again = await ask(name, { headers: { ...headers, 'If-None-Match': tag } });
        sound(again, name, 304);
        assert.equal(again.body.length, 0);
        assert.equal(again.heads['content-encoding'], undefined, 'a 304 sends no file');
        assert.deepEqual(again.heads.etag, [tag]);
        const part = await ask(name, { headers: { ...headers, Range: 'bytes=10-109' } });
        // nginx answers a range of a ready .gz with the whole file, which the protocol allows
        sound(part, name, ending === 'gz' ? part.status : 206);
        assert.ok(part.body.equals(part.status === 206 ? whole.body.subarray(10, 110) : whole.body), `${name}: range for ${accept}`);
        assert.deepEqual(part.heads['content-encoding'], ending && [SAID[ending]]);
      }
      assert.equal(tags.size, 3, `${name}: each packing has an ETag of its own`);
    }
    for (const accept of ['br, gzip', 'gzip', 'identity'])
      for (const folder of FOLDERS)
        for (const name of [`/${folder}/gone.js`, `/${folder}/gone.svg`, `/${folder}/gone.png`]) {
          const answer = await ask(name, { headers: { 'Accept-Encoding': accept } });
          sound(answer, name, 404);
          assert.equal(answer.heads['content-encoding'], undefined);
        }
    for (const name of [script, picture('brand'), picture('coins')])
      for (const ending of ['.br', '.gz', '%2ebr', '.b%72', '.br.br'])
        for (const accept of ['br, gzip', 'identity'])
          sound(await ask(name + ending, { headers: { 'Accept-Encoding': accept } }), name, 404);
  });

  await t.test('every page is lighter, with brotli by about a seventh', async () => {
    const weigh = async (names, accept, before) => {
      let sum = 0;
      for (const name of names)
        sum += (await ask(`/${name}`.replace('//', '/'), { headers: { 'Accept-Encoding': accept }, before })).body.length;
      return sum;
    };
    for (const [page, names] of Object.entries(pages)) {
      // index.html goes out as before, so both sides count it the same way
      const was = await weigh(names, 'br, gzip', true);
      const [gz, br] = [await weigh(names, 'gzip'), await weigh(names, 'br, gzip')];
      t.diagnostic(`${page}: ${was} bytes packed for each visitor, ${gz} from the ready .gz, ${br} from the ready .br`);
      assert.ok(gz <= was, `${page}: ${gz} with gzip, ${was} before`);
      assert.ok(br <= was * BROTLI_AT_MOST, `${page}: ${br} with brotli, ${was} before`);
    }
  });
});
