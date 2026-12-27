// tooling-tests: first. Fetches the pinned blackbox-exporter and promtool (~3 s on CI).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, openSync, mkdtempSync, readFileSync, writeFileSync, copyFileSync, rmSync, chmodSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { once } from 'node:events';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { composeConfig, render, targetsOf, OUT } from './probe-targets.mjs';

const INFRA = import.meta.dirname;
const COMPOSE = readFileSync(join(INFRA, '..', '..', 'docker-compose.yml'), 'utf8');
const imageOf = (service) => {
  const m = new RegExp(`^  ${service}:\\n(?:    .*\\n)*?    image: (\\S+)`, 'm').exec(COMPOSE);
  assert.ok(m, `docker-compose.yml has no image for ${service}`);
  return m[1];
};
const blockOf = (service) => {
  const m = new RegExp(`^  ${service}:\\n((?:    .*\\n|\\s*\\n)*)`, 'm').exec(COMPOSE);
  assert.ok(m, `docker-compose.yml has no ${service} service`);
  return m[1];
};
const run = (args) => spawnSync('docker', args, { encoding: 'utf8' });
const say = (m) => {
  const grandparent = /^PPid:\s+(\d+)$/m.exec(readFileSync(`/proc/${process.ppid}/status`, 'utf8'))[1];
  writeFileSync(`/proc/${grandparent}/fd/1`, `MEASURE ${Math.round(performance.now())} ${m}\n`, { flag: 'a' });
};
say(
  `loaded; since the runner started this file: ${Date.now() - (Number(/btime (\d+)/.exec(readFileSync('/proc/stat', 'utf8'))[1]) * 1000 + Number(readFileSync(`/proc/${process.ppid}/stat`, 'utf8').split(') ')[1].split(' ')[19]) * 10)} ms`,
);
process.on('exit', () => say('exit'));
const containers = [];
const children = [];
const dirs = [];
after(() => {
  for (const id of containers) run(['rm', '-f', id]);
  for (const c of children) c.kill('SIGKILL');
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const tempDir = (prefix) => {
  const d = mkdtempSync(join(tmpdir(), prefix));
  chmodSync(d, 0o755);
  dirs.push(d);
  return d;
};

// On Linux the programs come straight out of the pinned images' layers, each checked against its digest, and run here.
// `docker pull` first forces every unwritten byte of the disk out, on CI the whole node_modules just unpacked: ~7 s.
// Elsewhere these Linux programs can't run, so Docker runs the image.
const DIRECT = process.platform === 'linux';
const exec = promisify(execFile);
const curl = async (args) => (await exec('curl', ['-fsSL', '--retry', '3', '--max-time', '60', ...args], { maxBuffer: 2 ** 24 })).stdout;

// Unpacks a layer while it is still downloading. Nothing runs from it before its digest was right.
async function unpackLayer(url, token, digest, dir, wanted) {
  const from = spawn('curl', ['-fsSL', '--max-time', '60', '-H', `Authorization: Bearer ${token}`, url], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const to = spawn('tar', ['-xz', '-C', dir, '--no-same-owner', ...(wanted ? [wanted] : [])], { stdio: ['pipe', 'inherit', 'inherit'] });
  const ended = Promise.all([once(from, 'close'), once(to, 'close')]);
  const hash = createHash('sha256');
  const tee = async function* (chunks) {
    for await (const c of chunks) {
      hash.update(c);
      yield c;
    }
  };
  const [[[got], [unpacked]]] = await Promise.all([ended, pipeline(from.stdout, tee, to.stdin)]);
  assert.deepEqual([got, unpacked], [0, 0], `${url}: curl and tar ended with ${got} and ${unpacked}`);
  assert.equal(`sha256:${hash.digest('hex')}`, digest, `${url} is not what its digest says`);
}

async function unpack(service, dir, wanted = null) {
  const [, repo, tag] =
    /^([\w.-]+\/[\w.-]+):([\w.-]+)$/.exec(imageOf(service)) ?? assert.fail(`${service}: not a Docker Hub image with a tag`);
  const { token } = JSON.parse(await curl([`https://auth.docker.io/token?service=registry.docker.io&scope=repository:${repo}:pull`]));
  say(`${service} token`);
  const get = (path, ...args) => curl(['-H', `Authorization: Bearer ${token}`, ...args, `https://registry-1.docker.io/v2/${repo}/${path}`]);
  const checked = async (path, digest, ...args) => {
    const text = await get(`${path}/${digest}`, ...args);
    assert.equal(`sha256:${createHash('sha256').update(text).digest('hex')}`, digest, `${service}: ${path} is not what its digest says`);
    return JSON.parse(text);
  };
  const accept = (kind) => ['-H', `Accept: application/vnd.docker.distribution.manifest.${kind}v2+json`];
  const arch = process.arch === 'x64' ? 'amd64' : process.arch;
  const list = JSON.parse(await get(`manifests/${tag}`, ...accept('list.')));
  const own = list.manifests.find((m) => m.platform.os === 'linux' && m.platform.architecture === arch);
  assert.ok(own, `${service}: no image for linux/${arch}`);
  const manifest = await checked('manifests', own.digest, ...accept(''));
  let layers = manifest.layers.map((l) => l.digest);
  if (wanted) {
    const { history } = await checked('blobs', manifest.config.digest);
    const at = history.filter((h) => !h.empty_layer).findIndex((h) => h.created_by.includes(` /${wanted} `));
    assert.ok(at >= 0, `${service}: no layer brings /${wanted}`);
    layers = [layers[at]];
  }
  say(`${service} manifests`);
  // In their order, because a later layer may replace a file of an earlier one.
  for (const digest of layers) {
    for (let left = 2; ; left -= 1) {
      try {
        await unpackLayer(`https://registry-1.docker.io/v2/${repo}/blobs/${digest}`, token, digest, dir, wanted);
        break;
      } catch (e) {
        if (left === 0) throw e;
      }
    }
  }
  say(`${service} unpacked`);
  return join(dir, 'bin');
}
// Both start now, side by side. A failure is thrown in the test that awaits it.
const fetched = (...args) => {
  const bin = unpack(...args);
  bin.catch(() => {});
  return bin;
};
const exporterBin = DIRECT && fetched('blackbox-exporter', tempDir('probe-exporter-'));
const promtoolBin = DIRECT && fetched('prometheus', tempDir('probe-promtool-'), 'bin/promtool');

test('probe-targets.json is what docker-compose.apps.yml gives today, and holds every service with a healthcheck', () => {
  say('test 1 starts');
  const config = composeConfig();
  assert.equal(readFileSync(OUT, 'utf8'), render(config), 'stale: run node tooling/infra/probe-targets.mjs');
  assert.ok(config.services['svc-edge'].environment.EDGE_UPSTREAMS_OFF.split(',').includes('AGENTS_URL'));
  assert.ok(!config.services['svc-agents']);
  const probed = new Set(targetsOf(config).map((g) => g.labels.service));
  const withHealthcheck = Object.entries(config.services)
    .filter(([, d]) => d.healthcheck && !(d.profiles ?? []).some((p) => p !== 'beta'))
    .map(([n]) => n);
  assert.ok(withHealthcheck.length >= 19, `only ${withHealthcheck.length} services with a healthcheck were read`);
  assert.deepEqual([...probed].sort(), withHealthcheck.sort());
  for (const s of ['svc-bank', 'svc-identity', 'postgres', 'redis']) assert.ok(probed.has(s), `${s} is not probed`);
});

test('a new service with a healthcheck is probed; one outside the beta is not; an unknown check refuses by name', () => {
  say('test 2 starts');
  const node = { test: ['CMD', 'node', '/app/tooling/infra/healthcheck.mjs'] };
  const services = {
    'svc-new': { healthcheck: node, environment: { HTTP_PORT: '4099' } },
    'svc-next': { healthcheck: node, environment: { HEALTHCHECK_PORT: '3200', HEALTHCHECK_PATH: '/', HTTP_PORT: '1' } },
    'svc-curl': { healthcheck: { test: ['CMD', 'curl', '-fsS', 'http://127.0.0.1:4098/health'] } },
    'svc-beta': { profiles: ['beta'], healthcheck: node, environment: { HTTP_PORT: '4097' } },
    'svc-fix': { profiles: ['fix'], healthcheck: node, environment: { HTTP_PORT: '4096' } },
    'svc-off': { healthcheck: { disable: true, test: ['NONE'] } },
    'no-check': {},
  };
  assert.deepEqual(targetsOf({ services }), [
    { targets: ['http://svc-beta:4097/health'], labels: { service: 'svc-beta', __param_module: 'http_2xx' } },
    { targets: ['http://svc-curl:4098/health'], labels: { service: 'svc-curl', __param_module: 'http_2xx' } },
    { targets: ['http://svc-new:4099/health'], labels: { service: 'svc-new', __param_module: 'http_2xx' } },
    { targets: ['http://svc-next:3200/'], labels: { service: 'svc-next', __param_module: 'http_2xx' } },
  ]);
  assert.throws(
    () => targetsOf({ services: { 'svc-odd': { healthcheck: { test: ['CMD', '/bin/check-me'] } } } }),
    /svc-odd: its healthcheck \(CMD \/bin\/check-me\) has no probe: translate it in tooling\/infra\/probe-targets\.mjs/,
  );
  assert.throws(() => targetsOf({ services: { 'no-check': {} } }), /refusing to write an empty probe list/);
});

test('Prometheus reads the probe list, the compose file mounts it, and the exporter runs in profile beta', () => {
  say('test 3 starts');
  const prom = readFileSync(join(INFRA, 'prometheus.yaml'), 'utf8');
  const job = prom.slice(prom.indexOf('- job_name: app-health'));
  assert.match(job, /files: \['probe-targets\.json'\]/);
  assert.match(job, /replacement: blackbox-exporter:9115/);
  assert.match(blockOf('prometheus'), /- \.\/tooling\/infra\/probe-targets\.json:\/etc\/prometheus\/probe-targets\.json:ro/);
  const bb = blockOf('blackbox-exporter');
  assert.match(bb, /profiles: \['beta'\]/);
  assert.match(bb, /- \.\/tooling\/infra\/blackbox\.yaml:\/etc\/blackbox\/blackbox\.yaml:ro/);
  assert.doesNotMatch(bb, /ports:/);
});

test('each probe module passes a live target and fails a dead one, in the pinned exporter', async () => {
  say('test 4 starts');
  const www = tempDir('probe-www-');
  mkdirSync(join(www, 'cgi-bin'));
  const cgi = (name, status, body) => {
    const f = join(www, 'cgi-bin', name);
    writeFileSync(f, `#!/bin/sh\nprintf 'Status: ${status}\\r\\nContent-Type: application/json\\r\\n\\r\\n%s' '${body}'\n`);
    chmodSync(f, 0o755);
  };
  cgi('health', '200 OK', '{"status":"ok"}');
  cgi('sick', '503 Service Unavailable', '{"status":"down"}');
  cgi('rpc', '200 OK', '{"jsonrpc":"2.0","id":1,"result":"0x1"}');
  cgi('rpc-error', '200 OK', '{"jsonrpc":"2.0","id":1,"error":{"code":-32601}}');
  // An address of its own, so that nothing else on this machine is in the way or answers in its place.
  const ip = `127.${randomInt(1, 255)}.${randomInt(256)}.${randomInt(1, 255)}`;
  const web = `${ip}:29115`;
  const live = `${ip}:28545`;
  let inside;
  let logs;
  if (DIRECT) {
    const env = { ...process.env, PATH: `${await exporterBin}:${process.env.PATH}` };
    const out = join(www, 'log');
    const start = (cmd, args) => children.push(spawn(cmd, args, { env, stdio: ['ignore', 'ignore', openSync(out, 'a')] }));
    start('httpd', ['-f', '-p', live, '-h', www]);
    start('blackbox_exporter', [`--config.file=${join(INFRA, 'blackbox.yaml')}`, `--web.listen-address=${web}`]);
    inside = (args) => spawnSync(args[0], args.slice(1), { encoding: 'utf8', env });
    logs = () => readFileSync(out, 'utf8');
  } else {
    const id = execFileSync(
      'docker',
      [
        'run',
        '-d',
        '--name',
        `probe-test-${randomBytes(4).toString('hex')}`,
        '-v',
        `${join(INFRA, 'blackbox.yaml')}:/etc/blackbox/blackbox.yaml:ro`,
        '-v',
        `${www}:/www:ro`,
        '--entrypoint',
        'sh',
        imageOf('blackbox-exporter'),
        '-c',
        `httpd -p ${live} -h /www && exec blackbox_exporter --config.file=/etc/blackbox/blackbox.yaml --web.listen-address=${web}`,
      ],
      { encoding: 'utf8' },
    ).trim();
    containers.push(id);
    inside = (args) => run(['exec', id, ...args]);
    logs = () => run(['logs', id]).stderr;
  }
  const ready = inside([
    'sh',
    '-c',
    `for i in $(seq 300); do wget -qO- http://${web}/-/healthy >/dev/null 2>&1 && wget -qO- http://${live}/cgi-bin/health >/dev/null 2>&1 && exit 0; sleep 0.1; done; exit 1`,
  ]);
  say('ready');
  assert.equal(ready.status, 0, logs());
  const probe = (module, target) => {
    const r = inside(['wget', '-qO-', `http://${web}/probe?module=${module}&target=${encodeURIComponent(target)}`]);
    assert.equal(r.status, 0, r.stderr);
    const m = /^probe_success (\d)$/m.exec(r.stdout);
    assert.ok(m, r.stdout);
    return Number(m[1]);
  };
  assert.equal(probe('http_2xx', `http://${live}/cgi-bin/health`), 1);
  assert.equal(probe('http_2xx', `http://${live}/cgi-bin/sick`), 0);
  assert.equal(probe('http_2xx', `http://${ip}:1/health`), 0);
  assert.equal(probe('tcp_connect', live), 1);
  assert.equal(probe('tcp_connect', `${ip}:1`), 0);
  assert.equal(probe('evm_rpc', `http://${live}/cgi-bin/rpc`), 1);
  assert.equal(probe('evm_rpc', `http://${live}/cgi-bin/rpc-error`), 0);
});

// promtool forces its small working files out to the disk, which has the same wait: in memory it has none.
const MEMORY = existsSync('/dev/shm') ? { TMPDIR: '/dev/shm' } : {};
const promtool = async (dir, args) =>
  DIRECT
    ? spawnSync(join(await promtoolBin, 'promtool'), args, { encoding: 'utf8', cwd: dir, env: { ...process.env, ...MEMORY } })
    : run(['run', '--rm', '--entrypoint', 'promtool', '-v', `${dir}:/cfg:ro`, '-w', '/cfg', imageOf('prometheus'), ...args]);

test('the rule tests fail on a planted fault: ServiceDown no longer reading the probes', async () => {
  say('test 5 starts');
  const dir = tempDir('alerts-probe-planted-');
  copyFileSync(join(INFRA, 'prometheus-alerts.test.yaml'), join(dir, 'prometheus-alerts.test.yaml'));
  const rules = readFileSync(join(INFRA, 'prometheus-alerts.yaml'), 'utf8');
  const planted = rules.replace(/(expr: up\{job!~"prometheus\|app-health"\} == 0) or probe_success\{job="app-health"\} == 0\n/, '$1\n');
  assert.notEqual(planted, rules, 'the plant did not apply');
  writeFileSync(join(dir, 'prometheus-alerts.yaml'), planted);
  const r = await promtool(dir, ['test', 'rules', 'prometheus-alerts.test.yaml']);
  say('promtool ran');
  for (const [n, e] of [
    ['same', {}],
    ['GOGC=off', { GOGC: 'off' }],
    ['disk', { TMPDIR: '/tmp' }],
  ]) {
    const t = performance.now();
    spawnSync(
      'bash',
      [
        '-c',
        `TIMEFORMAT='%R real %U user %S sys'; time ${await promtoolBin}/promtool test rules prometheus-alerts.test.yaml >/dev/null 2>&1`,
      ],
      { cwd: dir, env: { ...process.env, ...MEMORY, ...e }, stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8' },
    )
      .stderr.split('\n')
      .filter(Boolean)
      .forEach((l) => say(`${n}: ${l}`));
  }
  assert.notEqual(r.status, 0, 'promtool passed a planted fault');
  assert.match(r.stdout + r.stderr, /svc-bank is down/);
});
