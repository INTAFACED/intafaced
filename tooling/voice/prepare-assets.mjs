#!/usr/bin/env node
/**
 * Prepares self-hosted on-device speech assets (pinned whisper.cpp v1.9.6 WASM runtimes +
 * SHA-256-verified MIT ggml-small-q5_1.bin) into the local voice asset directory
 * (default: ~/.intafaced/voice-assets, override via INTAFACED_VOICE_ASSETS_DIR or --out <dir>).
 *
 * The browser never fetches any file from a third party: our own server serves /voice/* from this
 * verified directory (and apps/customer/dist/voice/ for worker.js).
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');

export const EMSDK_IMAGE = 'emscripten/emsdk:7.0.5@sha256:b65cf3fb6a6737d45401458342164e1e5a1f20b5917bc4dc6c445bae6a0f10c1';
export const VOICE_MODEL = Object.freeze({
  file: 'ggml-small-q5_1.bin',
  url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small-q5_1.bin',
  sha256: 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb',
  bytes: 190_085_487,
  license: 'MIT (OpenAI Whisper small, ggml q5_1 quantization)',
});

export const VOICE_RUNTIME_FILES = Object.freeze(['whisper-webgpu.js', 'whisper-webgpu.wasm', 'whisper-cpu.js', 'whisper-cpu.wasm']);

export function defaultVoiceAssetsDir(env = process.env) {
  const override = env.INTAFACED_VOICE_ASSETS_DIR?.trim();
  return override ? path.resolve(override) : path.join(os.homedir(), '.intafaced', 'voice-assets');
}

export function sha256File(filePath) {
  const hash = createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(1024 * 1024);
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) hash.update(buf.subarray(0, n));
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function modelReady(dir) {
  const dest = path.join(dir, VOICE_MODEL.file);
  const st = fs.statSync(dest, { throwIfNoEntry: false });
  if (!st || !st.isFile() || st.size !== VOICE_MODEL.bytes) return false;
  return sha256File(dest) === VOICE_MODEL.sha256;
}

function runtimesReady(dir) {
  const manifestPath = path.join(dir, 'runtime-manifest.json');
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    return false;
  }
  if (manifest?.emsdkImage !== EMSDK_IMAGE) return false;
  for (const name of VOICE_RUNTIME_FILES) {
    const full = path.join(dir, name);
    const st = fs.statSync(full, { throwIfNoEntry: false });
    if (!st || !st.isFile() || st.size === 0) return false;
    if (manifest?.files?.[name]?.sha256 !== sha256File(full)) return false;
  }
  return true;
}

async function ensureModel(dir) {
  if (modelReady(dir)) return;
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, VOICE_MODEL.file);
  const tmp = `${dest}.${process.pid}.tmp`;
  const res = await fetch(VOICE_MODEL.url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`Model download failed: HTTP ${res.status}`);
  const hash = createHash('sha256');
  let written = 0;
  const out = fs.createWriteStream(tmp);
  try {
    for await (const chunk of res.body) {
      const buf = Buffer.from(chunk);
      hash.update(buf);
      written += buf.length;
      if (!out.write(buf)) await new Promise((r) => out.once('drain', r));
    }
    await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
    const got = hash.digest('hex');
    if (written !== VOICE_MODEL.bytes || got !== VOICE_MODEL.sha256) {
      throw new Error(
        `Model checksum mismatch: got ${got} (${written} bytes), expected ${VOICE_MODEL.sha256} (${VOICE_MODEL.bytes} bytes)`,
      );
    }
    fs.renameSync(tmp, dest);
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {}
    throw err;
  }
}

function buildRuntimes(dir) {
  if (runtimesReady(dir)) return;
  fs.mkdirSync(dir, { recursive: true });
  const tmpOut = fs.mkdtempSync(path.join(dir, '.build-'));
  try {
    const hasLocalEmcc = spawnSync('emcc', ['--version'], { stdio: 'ignore' }).status === 0;
    let r;
    if (hasLocalEmcc && process.env.VOICE_BUILD_USE_DOCKER !== '1') {
      r = spawnSync('bash', [path.join(HERE, 'build-wasm.sh'), tmpOut], { cwd: REPO, stdio: 'inherit' });
    } else {
      const uid = typeof process.getuid === 'function' ? process.getuid() : null;
      const gid = typeof process.getgid === 'function' ? process.getgid() : null;
      const args = [
        'run',
        '--rm',
        ...(uid !== null && gid !== null ? ['-u', `${uid}:${gid}`, '-e', 'HOME=/tmp', '-e', 'EM_CACHE=/tmp/emcache'] : []),
        '-v',
        `${HERE}:/src:ro`,
        '-v',
        `${tmpOut}:/out`,
        EMSDK_IMAGE,
        'bash',
        '/src/build-wasm.sh',
        '/out',
      ];
      r = spawnSync('docker', args, { stdio: 'inherit' });
    }
    if (r.status !== 0) throw new Error(`WASM build failed with exit code ${r.status ?? 'null'}`);
    const files = {};
    for (const name of VOICE_RUNTIME_FILES) {
      const src = path.join(tmpOut, name);
      const dst = path.join(dir, name);
      fs.renameSync(src, dst);
      files[name] = { bytes: fs.statSync(dst).size, sha256: sha256File(dst) };
    }
    const manifest = {
      whisperTag: 'v1.9.6',
      whisperCommit: '96ec4d9823e9d0211944172da35f9f29134af990',
      emsdkImage: EMSDK_IMAGE,
      files,
    };
    fs.writeFileSync(path.join(dir, 'runtime-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  } finally {
    fs.rmSync(tmpOut, { recursive: true, force: true });
  }
}

export function voiceAssetsFastReady(dir = defaultVoiceAssetsDir()) {
  const modelStat = fs.statSync(path.join(dir, VOICE_MODEL.file), { throwIfNoEntry: false });
  if (!modelStat || !modelStat.isFile() || modelStat.size !== VOICE_MODEL.bytes) return false;
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(dir, 'runtime-manifest.json'), 'utf8'));
  } catch {
    return false;
  }
  if (manifest?.emsdkImage !== EMSDK_IMAGE) return false;
  for (const name of VOICE_RUNTIME_FILES) {
    const st = fs.statSync(path.join(dir, name), { throwIfNoEntry: false });
    if (!st || !st.isFile() || st.size === 0 || manifest?.files?.[name]?.bytes !== st.size) return false;
  }
  return true;
}

export function voiceAssetsReady(dir = defaultVoiceAssetsDir()) {
  return runtimesReady(dir) && modelReady(dir);
}

export async function prepareVoiceAssets({ dir = defaultVoiceAssetsDir(), skipWasm = false, skipModel = false } = {}) {
  if (!skipWasm) buildRuntimes(dir);
  if (!skipModel) await ensureModel(dir);
  return { dir, model: VOICE_MODEL, manifest: JSON.parse(fs.readFileSync(path.join(dir, 'runtime-manifest.json'), 'utf8')) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const outIdx = args.indexOf('--out');
  const dir = outIdx >= 0 && args[outIdx + 1] ? path.resolve(args[outIdx + 1]) : defaultVoiceAssetsDir();
  const skipWasm = args.includes('--model-only');
  const skipModel = args.includes('--wasm-only');
  const res = await prepareVoiceAssets({ dir, skipWasm, skipModel });
  console.log(JSON.stringify(res, null, 2));
}
