// The files of an image on Docker Hub, for pg-backup.test.mjs: Node downloads and unzips them in about 1 s, where a pull
// takes podman 5 s of work for each image. Everything read here is checked against its digest. Nothing is unpacked on this
// machine itself: a container does that.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { join } from 'node:path';
import { Readable, Transform, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { createGunzip } from 'node:zlib';

const ACCEPT = [
  'application/vnd.oci.image.index.v1+json',
  'application/vnd.docker.distribution.manifest.list.v2+json',
  'application/vnd.oci.image.manifest.v1+json',
  'application/vnd.docker.distribution.manifest.v2+json',
].join(', ');

const checked = (digest) => {
  const hash = createHash('sha256');
  return new Transform({
    transform(chunk, _, done) {
      hash.update(chunk);
      done(null, chunk);
    },
    flush(done) {
      const got = `sha256:${hash.digest('hex')}`;
      done(got === digest ? null : new Error(`Docker Hub sent ${got} for ${digest}`));
    },
  });
};

/** The image's `layers`, and soon after its settings (`config`) and the build step that made each layer (`steps`). */
export async function imageFiles(ref) {
  const [, path, version] = /^((?:[a-z0-9_-]+\/)?[a-z0-9_-]+):([\w.-]+)$/.exec(ref) ?? [];
  if (!path) throw new Error(`${ref} is not an image on Docker Hub`);
  const repo = path.includes('/') ? path : `library/${path}`;
  const headers = { accept: ACCEPT };
  const open = async (url) => {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(60_000) });
    if (!r.ok) throw new Error(`${url} answered ${r.status}`);
    return Readable.fromWeb(r.body);
  };
  const base = `https://registry-1.docker.io/v2/${repo}`;
  const get = async (what, digest) => {
    const parts = await (await open(`${base}/${what}/${digest}`)).pipe(checked(digest)).toArray();
    return Buffer.concat(parts);
  };
  const auth = await fetch(`https://auth.docker.io/token?service=registry.docker.io&scope=repository:${repo}:pull`);
  headers.authorization = `Bearer ${(await auth.json()).token}`;
  const index = JSON.parse(Buffer.concat(await (await open(`${base}/manifests/${version}`)).toArray()));
  const arch = { x64: 'amd64', arm64: 'arm64' }[process.arch];
  const entry = index.manifests?.find((m) => m.platform.os === 'linux' && m.platform.architecture === arch);
  if (!entry) throw new Error(`${ref} has no image for ${arch}`);
  const manifest = JSON.parse(await get('manifests', entry.digest));
  const settings = get('blobs', manifest.config.digest).then((text) => JSON.parse(text));
  settings.catch(() => {});
  return {
    layers: manifest.layers,
    config: settings.then((s) => s.config),
    steps: settings.then((s) => s.history.filter((h) => !h.empty_layer).map((h) => h.created_by)),
    /** Downloads `layers` into `dir`. By curl, because `fetch` keeps Node's one thread busy for seconds with a big one. */
    download: async (layers, dir) => {
      const files = layers.flatMap(({ digest }) => ['-o', fileIn(dir, digest), `${base}/blobs/${digest}`]);
      await promisify(execFile)('curl', ['-fsSLZ', '--max-time', '60', '-H', `Authorization: ${headers.authorization}`, ...files]);
    },
  };
}

const fileIn = (dir, digest) => join(dir, digest.slice(7));
const read = (dir, digest) => createReadStream(fileIn(dir, digest), { highWaterMark: 1 << 20 });
/** Checks a downloaded layer against its digest. */
export const checkLayer = ({ digest }, dir) =>
  pipeline(read(dir, digest), checked(digest), new Writable({ write: (_, __, done) => done() }));
/** Checks it and writes it to `to` as a plain tar, at once. */
export const plainLayer = ({ digest }, dir, to) =>
  pipeline(read(dir, digest), checked(digest), createGunzip({ chunkSize: 1 << 20 }), createWriteStream(to));
