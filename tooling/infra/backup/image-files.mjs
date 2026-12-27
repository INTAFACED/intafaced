// The files of an image on Docker Hub, for pg-backup.test.mjs: Node downloads and unzips them in about 1 s, where a pull
// takes podman 5 s of work for each image. Everything read here is checked against its digest. Nothing is unpacked on this
// machine itself: a container does that.
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { join } from 'node:path';
import { PassThrough, Transform, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { createGunzip } from 'node:zlib';

const ACCEPT = [
  'application/vnd.oci.image.index.v1+json',
  'application/vnd.docker.distribution.manifest.list.v2+json',
  'application/vnd.oci.image.manifest.v1+json',
  'application/vnd.docker.distribution.manifest.v2+json',
].join(', ');

const CURL = ['-fsSL', '--max-time', '60'];

const sameDigest = (hash, digest) => {
  const got = `sha256:${hash.digest('hex')}`;
  if (got !== digest) throw new Error(`Docker Hub sent ${got} for ${digest}`);
};

// Passes on what arrives in pieces of 1 MB: curl's own are 16 KB, and each would wait for its turn on a busy machine.
const checked = (digest) => {
  const hash = createHash('sha256');
  let waiting = [];
  let size = 0;
  const take = () => {
    const piece = Buffer.concat(waiting, size);
    waiting = [];
    size = 0;
    hash.update(piece);
    return piece;
  };
  return new Transform({
    transform(chunk, _, done) {
      waiting.push(chunk);
      size += chunk.length;
      if (size < 1 << 20) done();
      else done(null, take());
    },
    flush(done) {
      try {
        const last = take();
        sameDigest(hash, digest);
        done(null, last);
      } catch (e) {
        done(e);
      }
    },
  });
};

/** The image's `layers`, and soon after its settings (`config`) and the build step that made each layer (`steps`). */
export async function imageFiles(ref) {
  const [, path, version] = /^((?:[a-z0-9_-]+\/)?[a-z0-9_-]+):([\w.-]+)$/.exec(ref) ?? [];
  if (!path) throw new Error(`${ref} is not an image on Docker Hub`);
  const repo = path.includes('/') ? path : `library/${path}`;
  const headers = { accept: ACCEPT };
  const base = `https://registry-1.docker.io/v2/${repo}`;
  const get = async (what, digest) => {
    const r = await fetch(`${base}/${what}`, { headers, signal: AbortSignal.timeout(60_000) });
    if (!r.ok) throw new Error(`${ref}: ${what} answered ${r.status}`);
    const text = Buffer.from(await r.arrayBuffer());
    if (digest) sameDigest(createHash('sha256').update(text), digest);
    return JSON.parse(text);
  };
  const signIn = await fetch(`https://auth.docker.io/token?service=registry.docker.io&scope=repository:${repo}:pull`);
  headers.authorization = `Bearer ${(await signIn.json()).token}`;
  const auth = () => ['-H', `Authorization: ${headers.authorization}`];
  const index = await get(`manifests/${version}`);
  const arch = { x64: 'amd64', arm64: 'arm64' }[process.arch];
  const entry = index.manifests?.find((m) => m.platform.os === 'linux' && m.platform.architecture === arch);
  if (!entry) throw new Error(`${ref} has no image for ${arch}`);
  const manifest = await get(`manifests/${entry.digest}`, entry.digest);
  const settings = get(`blobs/${manifest.config.digest}`, manifest.config.digest);
  settings.catch(() => {});
  return {
    layers: manifest.layers,
    config: async () => (await settings).config,
    steps: async () => (await settings).history.filter((h) => !h.empty_layer).map((h) => h.created_by),
    /** Downloads `layers` into `dir`, each named after its digest, and checks them. */
    download: async (layers, dir) => {
      const files = layers.flatMap((l) => ['-o', fileOf(l, dir), `${base}/blobs/${l.digest}`]);
      await promisify(execFile)('curl', [...CURL, '-Z', ...auth(), ...files]);
      const nowhere = () => new Writable({ write: (_, __, done) => done() });
      await Promise.all(layers.map((l) => pipeline(createReadStream(fileOf(l, dir)), checked(l.digest), nowhere())));
    },
    /**
     * Writes one layer to the named pipe `to`, as a plain tar. It is unzipped while it arrives and waits in memory until
     * somebody reads the pipe. By curl, because `fetch` keeps Node's one thread busy for seconds with a big one.
     */
    stream: async ({ digest }, to) => {
      const curl = spawn('curl', [...CURL, ...auth(), `${base}/blobs/${digest}`], { stdio: ['ignore', 'pipe', 'inherit'] });
      const ended = new Promise((resolve, reject) => curl.once('error', reject).once('close', resolve));
      const [status] = await Promise.all([ended, pipeline(curl.stdout, checked(digest), ...unzip(to))]);
      if (status !== 0) throw new Error(`curl ended with ${status} for ${digest}`);
    },
  };
}

const fileOf = ({ digest }, dir) => join(dir, digest.slice(7));
const unzip = (to) => [createGunzip({ chunkSize: 1 << 20 }), new PassThrough({ highWaterMark: 1 << 30 }), createWriteStream(to)];
/** The same for a layer that `download` put into `dir`. */
export const unzipLayer = (layer, dir, to) => pipeline(createReadStream(fileOf(layer, dir), { highWaterMark: 1 << 20 }), ...unzip(to));
