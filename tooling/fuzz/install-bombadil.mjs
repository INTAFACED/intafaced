#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const BOMBADIL_VERSION = '0.8.1';
const ASSETS = {
  'linux-x64': { name: 'bombadil-x86_64-linux', sha256: '5a776ff47bf7408dda3878abd13b8e7757bdf05ec3a7249fcb95b9764181023f' },
  'linux-arm64': { name: 'bombadil-aarch64-linux', sha256: '9290b443aa2bb179187a936974c9314dc00319b87c140d6de0f2127d5e41051c' },
  'darwin-arm64': { name: 'bombadil-aarch64-darwin', sha256: '9ecba2e924612e403701975580e1f61b4cae1e2c1521aaa3a4d65c2ffda78d89' },
};

export function bombadilAsset(platform = process.platform, arch = process.arch) {
  const asset = ASSETS[`${platform}-${arch}`];
  if (!asset) throw new Error(`Bombadil ${BOMBADIL_VERSION} has no binary for ${platform}-${arch}`);
  return { ...asset, url: `https://github.com/antithesishq/bombadil/releases/download/v${BOMBADIL_VERSION}/${asset.name}` };
}

const sha256 = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

export async function ensureBombadil({
  dir = path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'intafaced', 'bombadil', BOMBADIL_VERSION),
} = {}) {
  const asset = bombadilAsset();
  const bin = path.join(dir, 'bombadil');
  if (fs.existsSync(bin) && sha256(bin) === asset.sha256) return bin;
  const res = await fetch(asset.url);
  if (!res.ok) throw new Error(`Bombadil download refused: ${res.status} ${asset.url}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  const got = createHash('sha256').update(bytes).digest('hex');
  if (got !== asset.sha256) throw new Error(`Bombadil ${asset.name} sha256 ${got} is not the pinned ${asset.sha256}`);
  fs.mkdirSync(dir, { recursive: true });
  const part = `${bin}.${process.pid}.part`;
  fs.writeFileSync(part, bytes, { mode: 0o755 });
  fs.renameSync(part, bin);
  return bin;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const bin = await ensureBombadil();
  const version = spawnSync(bin, ['--version'], { encoding: 'utf8' });
  if (version.status !== 0 || !version.stdout.includes(BOMBADIL_VERSION)) {
    process.stderr.write(`${bin} --version answered ${version.status}: ${version.stdout}${version.stderr}\n`);
    process.exit(1);
  }
  process.stdout.write(`${bin}\n${version.stdout}`);
}
