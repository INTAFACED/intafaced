// tooling-tests: first. Fetches the pinned blackbox-exporter and promtool (~3 s on CI).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';
import { openSync, statfsSync, mkdtempSync, readFileSync, writeFileSync, rmSync, chmodSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomInt } from 'node:crypto';
import { inThread } from './image-programs.mjs';
import { render, targetsOf, OUT } from './probe-targets.mjs';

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
  const born =
    Number(/btime (\d+)/.exec(readFileSync('/proc/stat', 'utf8'))[1]) * 1000 +
    Number(readFileSync(`/proc/${process.ppid}/stat`, 'utf8').split(') ')[1].split(' ')[19]) * 10;
  writeFileSync(
    `/proc/${grandparent}/fd/1`,
    `MEASURE ${Math.round(performance.now())} ${m} (${Date.now() - born} ms of the file, up to 1 s off)\n`,
    { flag: 'a' },
  );
};
say('loaded');
process.on('exit', () => say('exit'));
const containers = [];
const children = [];
const dirs = [];
after(() => {
  for (const id of containers) run(['rm', '-f', id]);
  for (const c of children) c.kill('SIGKILL');
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const tempDir = (prefix, parent = tmpdir()) => {
  const d = mkdtempSync(join(parent, prefix));
  chmodSync(d, 0o755);
  dirs.push(d);
  return d;
};

// Linux runs the images' own programs as they are (image-programs.mjs says why). Elsewhere Docker runs the images.
const DIRECT = process.platform === 'linux';
// What the programs are and what they write stays in memory, if there is room and programs may run there. On CI over 1 GB
// waits for the disk when this starts: more would have Linux write it now, and whoever reads or saves a file waits for it.
const memoryDir = () => {
  try {
    const { bavail, bsize } = statfsSync('/dev/shm');
    if (bavail * bsize < 2 ** 30) return tmpdir();
    const probe = join(tempDir('probe-memory-', '/dev/shm'), 'runs');
    writeFileSync(probe, '#!/bin/sh\n', { mode: 0o755 });
    return spawnSync(probe).status === 0 ? '/dev/shm' : tmpdir();
  } catch {
    return tmpdir();
  }
};
const MEMORY = memoryDir();
const programs = async (service, only) => {
  const dir = tempDir(`probe-${service}-`, MEMORY);
  await inThread(import.meta.resolve('./image-programs.mjs'), 'unpackImage', imageOf(service), dir, only);
  return join(dir, 'bin');
};
// These start now, side by side, each in a thread of its own: a test that waits for a process holds none of them up.
const promtoolBin = DIRECT && programs('prometheus', 'bin/promtool');
const exporterBin = DIRECT && programs('blackbox-exporter');
const composed = inThread(import.meta.resolve('./probe-targets.mjs'), 'composeConfig');
for (const started of [promtoolBin, exporterBin]) if (started) started.catch(() => {});

const outcome = (cmd, args, options = {}) =>
  new Promise((done, fail) => {
    const child = execFile(cmd, args, { encoding: 'utf8', ...options }, (_, stdout, stderr) =>
      child.exitCode === null
        ? fail(new Error(`${cmd} did not run to its end: ${stderr}`))
        : done({ status: child.exitCode, stdout, stderr }),
    );
  });
// It ends within a second or two, so it needn't clean up its own memory.
const PROMTOOL_ENV = { ...process.env, TMPDIR: MEMORY, GOGC: 'off' };
const promtoolTest = async (dir, files) => {
  if (!DIRECT) {
    const mount = ['-v', `${dir}:/cfg:ro`, '-w', '/cfg'];
    return [
      await outcome('docker', ['run', '--rm', '--entrypoint', 'promtool', ...mount, imageOf('prometheus'), 'test', 'rules', ...files]),
    ];
  }
  const cmd = join(await promtoolBin, 'promtool');
  return Promise.all(files.map((f) => outcome(cmd, ['test', 'rules', f], { cwd: dir, env: PROMTOOL_ENV })));
};
// promtool takes the groups of a file one after the other, though each has a database of its own: one file for each group.
const groupsOf = (text) => {
  const [head, ...groups] = text.split(/^(?=  - name: )/m);
  assert.match(head, /^tests:\n$/m);
  assert.ok(groups.length > 1 && groups.length === text.match(/^ *- name:/gm).length, 'a group of rule tests was not found');
  assert.ok(
    groups.every((g) => !/^\S/m.test(g.replace(/^#.*$/gm, ''))),
    'something stands behind the groups of rule tests',
  );
  return groups.map((g) => head + g);
};
composed.then(() => say('compose answered'));
promtoolBin.then(() => say('promtool there'));
exporterBin.then(() => say('exporter there'));
const plantedRun = async () => {
  const dir = tempDir('alerts-probe-planted-');
  const files = groupsOf(readFileSync(join(INFRA, 'prometheus-alerts.test.yaml'), 'utf8')).map((text, i) => {
    writeFileSync(join(dir, `group-${i}.test.yaml`), text);
    return `group-${i}.test.yaml`;
  });
  const rules = readFileSync(join(INFRA, 'prometheus-alerts.yaml'), 'utf8');
  const planted = rules.replace(/(expr: up\{job!~"prometheus\|app-health"\} == 0) or probe_success\{job="app-health"\} == 0\n/, '$1\n');
  assert.notEqual(planted, rules, 'the plant did not apply');
  writeFileSync(join(dir, 'prometheus-alerts.yaml'), planted);
  const runs = await promtoolTest(dir, files);
  return { status: Math.max(...runs.map((r) => r.status)), said: runs.map((r) => r.stdout + r.stderr).join('') };
};
// Runs beside the tests before its own, which reads the answer and throws what went wrong.
const planted = plantedRun();
planted.catch(() => {});
planted.then(() => say('promtool ran'));

test('probe-targets.json is what docker-compose.apps.yml gives today, and holds every service with a healthcheck', async () => {
  say('test 1 starts');
  const config = await composed;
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

test('the rule tests fail on a planted fault: ServiceDown no longer reading the probes', async () => {
  say('test 5 starts');
  const r = await planted;
  assert.notEqual(r.status, 0, 'promtool passed a planted fault');
  assert.match(r.said, /svc-bank is down/);
});
