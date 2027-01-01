import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { garbledRead } from './read-again.mjs';
import { streamsAnew } from '../infra/ensure-streams.mjs';

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'read-again-')));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const put = (where, text) => {
  const file = join(dir, where);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, text);
  return file;
};
const says = (file) =>
  spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(file)})`], { encoding: 'utf8' }).stderr;
// What the machine of run 53054533869 wrote, with the file's place put in.
const garbled = (file) => `file://${file}:2049
琠敨猠杩慮畴敲椠⁳污敲摡⁹牷灡数Ɽ
 爠瑥牵⁮桴⁥楳湧瑡牵⹥
        

SyntaxError: Invalid or unexpected token
    at compileSourceTextModule (node:internal/modules/esm/utils:319:16)

Node.js v24.22.3`;

test('a sound file of a package that came garbled is named, so its step may begin anew', () => {
  const sound = put('node_modules/words/french.mjs', 'export const words = `abaisser`.split(" ");\n');
  assert.equal(garbledRead(garbled(sound)), sound);
});

test('a file that is really broken is never excused, as Node itself tells of it', () => {
  const broken = put('node_modules/broken/index.mjs', 'export const words = `abaisser`;\n‬牷;\n');
  const said = says(broken);
  assert.match(said, /SyntaxError: Invalid or unexpected token/);
  assert.equal(garbledRead(said), null);
  assert.equal(
    garbledRead(said, () => true),
    broken,
    'only that the file does not parse speaks against it',
  );
});

test('a file of ours and any other error stay what they are', () => {
  assert.equal(garbledRead(garbled(put('packages/ours/index.mjs', 'export const a = 1;\n'))), null);
  const throws = put('node_modules/throws/index.mjs', 'throw new TypeError("no");\n');
  assert.equal(garbledRead(says(throws)), null);
  assert.equal(garbledRead('the TEST chain refused the seed: wrong chain id'), null);
});

test('streams read anew by another process: what it made is told, and what is broken there too still stops the start', async () => {
  const where = { url: 'nats://127.0.0.1:1', prefix: 'test' };
  assert.deepEqual(await streamsAnew(where, put('makes.mjs', 'console.log([process.env.NATS_STREAM_PREFIX, "ledger"].join(","));\n')), [
    'test',
    'ledger',
  ]);
  await assert.rejects(
    streamsAnew(where, put('breaks.mjs', 'export const a = ;\n')),
    /again in a new process: [\s\S]*breaks\.mjs[\s\S]*SyntaxError/,
  );
});
