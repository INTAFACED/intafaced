// The programs of a pinned Docker Hub image as plain files, for probe-targets.test.mjs. `docker pull` first forces every
// unwritten byte of the disk out, on CI the whole node_modules just unpacked: ~7 s. Everything is checked against the
// digests of the tag's own list. A thread of its own fetches, so that a test waiting for a process doesn't hold it up.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { createGunzip } from 'node:zlib';

const exec = promisify(execFile);
const sha256 = (hash) => `sha256:${hash.digest('hex')}`;
const curlText = async (...args) =>
  (await exec('curl', ['-fsSL', '--retry', '3', '--max-time', '60', ...args], { maxBuffer: 2 ** 24 })).stdout;

const download = (url, auth) => {
  const from = spawn('curl', ['-fsSL', '--max-time', '60', ...auth, url], { stdio: ['ignore', 'pipe', 'inherit'] });
  return { from, ended: once(from, 'close') };
};

// Unpacks a layer while it is still downloading. The caller runs nothing from it before its digest was right.
async function unpackLayer({ from, ended: fetched }, url, digest, dir, only) {
  const to = spawn('tar', ['-x', '-C', dir, '--no-same-owner', ...(only ? [only] : [])], { stdio: ['pipe', 'inherit', 'inherit'] });
  const ended = Promise.all([fetched, once(to, 'close')]);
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

async function unpackImage(image, dir, only) {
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
  // Downloaded side by side, but unpacked in their order: a later layer may replace a file of an earlier one.
  const urls = layers.map((digest) => at(`blobs/${digest}`));
  const first = urls.map((url) => download(url, auth));
  for (const [i, digest] of layers.entries()) {
    for (let left = 2; ; left -= 1) {
      try {
        await unpackLayer(left === 2 ? first[i] : download(urls[i], auth), urls[i], digest, dir, only);
        break;
      } catch (e) {
        if (left === 0) throw e;
      }
    }
  }
}

/** Starts at once. Resolves with the folder of the image's programs; a failure is thrown where that is awaited. */
export function programsOf(image, dir, only = null) {
  const bin = new Promise((done, fail) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { image, dir, only } });
    worker.once('message', () => done(join(dir, 'bin')));
    worker.once('error', fail);
    worker.once('exit', (code) => fail(new Error(`${image}: the fetching thread ended with ${code}`)));
  });
  bin.catch(() => {});
  return bin;
}

if (!isMainThread && workerData?.image) {
  await unpackImage(workerData.image, workerData.dir, workerData.only);
  parentPort.postMessage('unpacked');
}
