// The programs of a pinned Docker Hub image as plain files, for probe-targets.test.mjs. `docker pull` first forces every
// unwritten byte of the disk out, on CI the whole node_modules just unpacked: ~7 s. Everything is checked against the
// digests of the tag's own list.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { createGunzip } from 'node:zlib';

const exec = promisify(execFile);
const sha256 = (hash) => `sha256:${hash.digest('hex')}`;
const curlText = async (...args) =>
  (await exec('curl', ['-fsSL', '--retry', '3', '--max-time', '60', ...args], { maxBuffer: 2 ** 24 })).stdout;

// Unpacks a layer while it is still downloading. The caller runs nothing from it before its digest was right.
async function unpackLayer(url, auth, digest, dir, only) {
  const from = spawn('curl', ['-fsSL', '--max-time', '60', ...auth, url], { stdio: ['ignore', 'pipe', 'inherit'] });
  const to = spawn('tar', ['-x', '-C', dir, '--no-same-owner', '--exclude=etc', '--exclude=usr', ...(only ? [only] : [])], {
    stdio: ['pipe', 'inherit', 'inherit'],
  });
  const ended = Promise.all([once(from, 'close'), once(to, 'close')]);
  const hash = createHash('sha256');
  const hashed = async function* (chunks) {
    for await (const c of chunks) {
      hash.update(c);
      yield c;
    }
  };
  const [[[got], [unpacked]]] = await Promise.all([ended, pipeline(from.stdout, hashed, createGunzip({ chunkSize: 2 ** 18 }), to.stdin)]);
  assert.deepEqual([got, unpacked], [0, 0], `${url}: curl and tar ended with ${got} and ${unpacked}`);
  assert.equal(sha256(hash), digest, `${url} is not what its digest says`);
}

/** Puts an image's `bin`, or only the program named, into a folder; its settings and time zones stay behind. */
export async function unpackImage(image, dir, only) {
  const [, repo, tag] = /^([\w.-]+\/[\w.-]+):([\w.-]+)$/.exec(image) ?? assert.fail(`${image} is not a Docker Hub image with a tag`);
  const { token } = JSON.parse(await curlText(`https://auth.docker.io/token?service=registry.docker.io&scope=repository:${repo}:pull`));
  const auth = ['-H', `Authorization: Bearer ${token}`];
  const at = (path) => `https://registry-1.docker.io/v2/${repo}/${path}`;
  const accept = (kind) => ['-H', `Accept: application/vnd.docker.distribution.manifest.${kind}v2+json`];
  const checked = async (path, digest, ...args) => {
    const text = await curlText(...auth, ...args, at(`${path}/${digest}`));
    assert.equal(sha256(createHash('sha256').update(text)), digest, `${image}: ${path} is not what its digest says`);
    return JSON.parse(text);
  };
  const arch = process.arch === 'x64' ? 'amd64' : process.arch;
  const { manifests } = JSON.parse(await curlText(...auth, ...accept('list.'), at(`manifests/${tag}`)));
  const own = manifests.find((m) => m.platform.os === 'linux' && m.platform.architecture === arch);
  assert.ok(own, `${image} has nothing for linux/${arch}`);
  const manifest = await checked('manifests', own.digest, ...accept(''));
  let layers = manifest.layers.map((l) => l.digest);
  if (only) {
    const { history } = await checked('blobs', manifest.config.digest);
    const index = history.filter((h) => !h.empty_layer).findIndex((h) => h.created_by.includes(` /${only} `));
    assert.ok(index >= 0, `${image}: no layer brings /${only}`);
    layers = [layers[index]];
  }
  // In their order, because a later layer may replace a file of an earlier one.
  for (const digest of layers) {
    for (let left = 2; ; left -= 1) {
      try {
        await unpackLayer(at(`blobs/${digest}`), auth, digest, dir, only);
        break;
      } catch (e) {
        if (left === 0) throw e;
      }
    }
  }
}

/** Runs a function that a module exports in a thread of its own, at once. A failure is thrown where the answer is awaited. */
export function inThread(module, name, ...args) {
  const answer = new Promise((done, fail) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { inThread: { module, name, args } } });
    worker.once('message', done);
    worker.once('error', fail);
    worker.once('exit', (code) => fail(new Error(`${name}: its thread ended with ${code} and no answer`)));
  });
  answer.catch(() => {});
  return answer;
}

if (!isMainThread && workerData?.inThread) {
  const { module, name, args } = workerData.inThread;
  // Not awaited here: this module may be the one it imports, which would then wait for itself.
  import(module).then(async (m) => parentPort.postMessage(await m[name](...args)));
}
