// The settings of a host, sealed, at the same other place as its database. A host that is gone comes back from two things: what
// lies there, and the recovery sheet, which only the founders have.
import { spawnSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** 32 letters nobody confuses, 160 bits: nobody guesses it, and it can be read out over the phone. */
export const recoveryCode = () =>
  [...randomBytes(32)]
    .map((byte) => LETTERS[byte % 32])
    .join('')
    .replace(/(.{4})(?=.)/g, '$1-');

const keyFrom = (code, salt) => scryptSync(code.replace(/[^A-Za-z0-9]/g, '').toUpperCase(), salt, 32, { N: 1 << 15, maxmem: 64 << 20 });
export function seal(text, code) {
  const [salt, nonce] = [randomBytes(16), randomBytes(12)];
  const cipher = createCipheriv('aes-256-gcm', keyFrom(code, salt), nonce);
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return Buffer.concat([salt, nonce, cipher.getAuthTag(), body]).toString('base64');
}
export function unseal(sealed, code) {
  const bytes = Buffer.from(sealed, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', keyFrom(code, bytes.subarray(0, 16)), bytes.subarray(16, 28));
  decipher.setAuthTag(bytes.subarray(28, 44));
  try {
    return Buffer.concat([decipher.update(bytes.subarray(44)), decipher.final()]).toString('utf8');
  } catch {
    throw new Error('this recovery code does not open what lies at the other place');
  }
}

/** `.env` and everything in `.env.d`, as one text. The sheet stays out: it opens the others. */
export function pack(root) {
  const files = {};
  const add = (path) => (files[path] = { mode: statSync(join(root, path)).mode & 0o777, text: readFileSync(join(root, path), 'utf8') });
  add('.env');
  for (const one of readdirSync(join(root, '.env.d'), { recursive: true, withFileTypes: true }))
    // The sheet must not lie beside what it opens, and the list of countries is everybody's and large.
    if (one.isFile() && !['recovery-sheet.txt', 'caller-country.conf'].includes(one.name))
      add(join(one.parentPath, one.name).slice(root.length + 1));
  return JSON.stringify(files);
}
export function unpack(root, text) {
  mkdirSync(join(root, '.env.d'), { mode: 0o700 });
  for (const [path, { mode, text: inside }] of Object.entries(JSON.parse(text))) {
    if (path !== '.env' && !/^\.env\.d\/[\w./-]+$/.test(path))
      throw new Error(`the sealed settings name a file that is none of ours: ${path}`);
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), inside);
    chmodSync(join(root, path), mode);
  }
}

const KEPT = '.env.d/settings-kept.txt';
const stampOf = (time) => time.toISOString().replace(/[:.]/g, '-');
const keptIn = (files) => (files[KEPT]?.text ?? '').split('\n').filter(Boolean);
/** Writes down that the settings are kept once more, and under which name. The list itself goes along with them. */
export function keptAs(root, now = new Date()) {
  const path = join(root, KEPT);
  const before = existsSync(path) ? readFileSync(path, 'utf8') : '';
  writeFileSync(path, `${before}${stampOf(now)}\n`, { mode: 0o600 });
  return stampOf(now);
}
/**
 * The settings that belong to the database of that minute: its passwords and its version were theirs. `latest` and what `read` gives are
 * packed settings. Answers with them, the name they lie under, and the names of what was decided since.
 */
export function settingsAt(latest, to, read) {
  const now = JSON.parse(latest);
  const all = keptIn(now);
  const then = `${to.replace(' ', 'T').replace(/:/g, '-')}${/:\d\d:\d\d/.test(to) ? '' : '-00'}`;
  const name = all.findLast((one) => one <= then) ?? all[0];
  if (!name || name === all.at(-1)) return { text: latest, name: name ?? null, since: [] };
  const files = JSON.parse(read(name));
  const values = (from) =>
    Object.fromEntries(
      Object.entries(from).flatMap(([file, { text }]) =>
        [...text.matchAll(/^([A-Z][A-Z0-9_]*)=(.*)$/gm)].map(([, key, value]) => [`${file} ${key}`, value]),
      ),
    );
  const [old, recent] = [values(files), values(now)];
  const since = [...new Set([...Object.keys(old), ...Object.keys(recent)])].filter((key) => old[key] !== recent[key]);
  files[KEPT] = now[KEPT];
  return { text: JSON.stringify(files), name, since: [...new Set(since.map((key) => key.split(' ')[1]))].sort() };
}

/** One file to the store, or from it. The key goes in by the input, where no list of processes shows it. */
function curl({ endpoint, region, bucket, id, secret, ca }, name, more) {
  const config = `user = "${id}:${secret}"\n`;
  const args = ['-sS', '--fail-with-body', '--max-time', '60', '--aws-sigv4', `aws:amz:${region}:s3`, '-K', '-'];
  const out = spawnSync('curl', [...args, ...(ca ? ['--cacert', ca] : []), ...more, `https://${endpoint}/${bucket}/${name}`], {
    input: config,
    encoding: 'utf8',
    maxBuffer: 64 << 20,
  });
  if (out.status !== 0)
    throw new Error(`the store for the backups did not take or give ${name}: ${`${out.stderr} ${out.stdout}`.slice(0, 400)}`);
  return out.stdout;
}
export function put(store, name, text) {
  const dir = mkdtempSync(join(tmpdir(), 'sealed-'));
  try {
    writeFileSync(join(dir, 'file'), text);
    curl(store, name, ['-T', join(dir, 'file')]);
  } finally {
    rmSync(dir, { recursive: true });
  }
}
export const get = (store, name) => curl(store, name, []);
