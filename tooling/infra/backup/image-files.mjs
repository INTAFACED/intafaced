// The files of an image on Docker Hub, for pg-backup.test.mjs. `docker pull` takes 7 to 19 s on GitHub's machine for what
// downloads and unpacks in 2 s, because Docker waits for the disk with every layer it stores. Everything read here is
// checked against its digest. Nothing is unpacked on this machine itself: a container does that, in its own files.
import { createHash } from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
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

/** The image's settings (`config`) and its `layers`, each with the build `step` that made it. */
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
  const read = async (what, digest) => {
    const parts = await (await open(`${base}/${what}/${digest}`)).pipe(checked(digest)).toArray();
    return Buffer.concat(parts);
  };
  const auth = await fetch(`https://auth.docker.io/token?service=registry.docker.io&scope=repository:${repo}:pull`);
  headers.authorization = `Bearer ${(await auth.json()).token}`;
  const index = JSON.parse(Buffer.concat(await (await open(`${base}/manifests/${version}`)).toArray()));
  const arch = { x64: 'amd64', arm64: 'arm64' }[process.arch];
  const entry = index.manifests?.find((m) => m.platform.os === 'linux' && m.platform.architecture === arch);
  if (!entry) throw new Error(`${ref} has no image for ${arch}`);
  const manifest = JSON.parse(await read('manifests', entry.digest));
  const { config, history } = JSON.parse(await read('blobs', manifest.config.digest));
  const steps = history.filter((h) => !h.empty_layer);
  return {
    config,
    layers: manifest.layers.map(({ digest, size }, i) => ({ digest, size, step: steps[i].created_by })),
    /** One layer as it is stored: a compressed tar. */
    layer: ({ digest }) => read('blobs', digest),
    /** One layer as a plain tar, written into `to` while it arrives. */
    layerInto: async ({ digest }, to) =>
      pipeline(await open(`${base}/blobs/${digest}`), checked(digest), createGunzip({ chunkSize: 1 << 20 }), to),
  };
}
