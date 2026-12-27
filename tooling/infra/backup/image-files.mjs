// An image for pg-backup.test.mjs without `docker pull`, which takes 7 to 19 s on GitHub's machine for files that
// download and unpack in about 2 s. Every layer comes from Docker Hub and is checked against its digest. Docker loads the
// small ones as an image; the big one is unpacked inside a container of that image, so none of its links or paths can
// reach this machine's own files.
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const BIG = 10_000_000;
const ACCEPT = [
  'application/vnd.oci.image.index.v1+json',
  'application/vnd.docker.distribution.manifest.list.v2+json',
  'application/vnd.oci.image.manifest.v1+json',
  'application/vnd.docker.distribution.manifest.v2+json',
].join(', ');

function sameDigest(hash, digest) {
  const got = `sha256:${hash.digest('hex')}`;
  if (got !== digest) throw new Error(`the registry sent ${got} for ${digest}`);
}

const ended = async (child, name) => {
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d));
  const [status] = await once(child, 'close');
  if (status !== 0) throw new Error(`${name} ended with ${status}: ${stderr.trim()}`);
};

/** What Docker Hub holds under `ref`: its settings, its layers with the build step of each, and how to get them. */
export async function imageFiles(ref) {
  const [, path, version] = /^((?:[a-z0-9_-]+\/)?[a-z0-9_-]+):([\w.-]+)$/.exec(ref) ?? [];
  if (!path) throw new Error(`${ref} is not an image on Docker Hub`);
  const repo = path.includes('/') ? path : `library/${path}`;
  const headers = [];
  const curl = (url) => ['-fsSL', '--connect-timeout', '10', '--max-time', '60', ...headers.flatMap((h) => ['-H', h]), url];
  const get = async (url, digest) => {
    const { stdout } = await exec('curl', curl(url), { encoding: 'buffer', maxBuffer: 1 << 26 });
    if (digest) sameDigest(createHash('sha256').update(stdout), digest);
    return stdout;
  };
  const { token } = JSON.parse(await get(`https://auth.docker.io/token?service=registry.docker.io&scope=repository:${repo}:pull`));
  headers.push(`Authorization: Bearer ${token}`, `Accept: ${ACCEPT}`);
  const base = `https://registry-1.docker.io/v2/${repo}`;
  const arch = { x64: 'amd64', arm64: 'arm64' }[process.arch];
  const index = JSON.parse(await get(`${base}/manifests/${version}`));
  const entry = index.manifests?.find((m) => m.platform.os === 'linux' && m.platform.architecture === arch);
  if (!entry) throw new Error(`${ref} has no image for ${arch}`);
  const manifest = JSON.parse(await get(`${base}/manifests/${entry.digest}`, entry.digest));
  const config = JSON.parse(await get(`${base}/blobs/${manifest.config.digest}`, manifest.config.digest));
  const steps = config.history.filter((h) => !h.empty_layer);
  const layers = manifest.layers.map((l, i) => ({ ...l, step: steps[i].created_by, diffId: config.rootfs.diff_ids[i] }));

  return {
    big: layers.filter((l) => l.size >= BIG),
    /** Loads the image without its big layers as `name`, by way of the empty folder `dir`. */
    async loadSmall(name, dir) {
      const small = layers.filter((l) => l.size < BIG);
      mkdirSync(dir);
      const files = await Promise.all(
        small.map(async ({ digest }, i) => {
          writeFileSync(join(dir, `${i}.tar.gz`), await get(`${base}/blobs/${digest}`, digest));
          return `${i}.tar.gz`;
        }),
      );
      const rootfs = { type: 'layers', diff_ids: small.map((l) => l.diffId) };
      writeFileSync(join(dir, 'config.json'), JSON.stringify({ ...config, rootfs, history: small.map((l) => ({ created_by: l.step })) }));
      writeFileSync(join(dir, 'manifest.json'), JSON.stringify([{ Config: 'config.json', RepoTags: [name], Layers: files }]));
      const pack = spawn('tar', ['-C', dir, '-cf', '-', 'manifest.json', 'config.json', ...files], { stdio: ['ignore', 'pipe', 'pipe'] });
      const load = spawn('docker', ['load', '-q'], { stdio: ['pipe', 'ignore', 'pipe'] });
      load.stdin.on('error', () => {}); // docker's own exit says why
      pack.stdout.pipe(load.stdin);
      await Promise.all([ended(pack, 'tar'), ended(load, 'docker load')]);
    },
    /** Sends one layer to a `docker` command that unpacks it from its input. */
    async unpack({ digest }, dockerArgs) {
      const from = spawn('curl', curl(`${base}/blobs/${digest}`), { stdio: ['ignore', 'pipe', 'pipe'] });
      const to = spawn('docker', dockerArgs, { stdio: ['pipe', 'ignore', 'pipe'] });
      const hash = createHash('sha256');
      from.stdout.on('data', (d) => hash.update(d));
      to.stdin.on('error', () => {}); // docker's own exit says why
      from.stdout.pipe(to.stdin);
      await Promise.all([ended(from, 'curl'), ended(to, 'docker')]);
      sameDigest(hash, digest);
    },
  };
}
