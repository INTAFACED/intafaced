import { spawn } from 'node:child_process';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { afterEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  assistantCall,
  assistantProof,
  assistantProposal,
  type AssistantDecision,
} from '@intafaced/contracts/identity-assistant-procedures';
import { begin, connector, matching, way } from './index.ts';
import { tools } from './tools.ts';
import { words } from './words.ts';

const invite = '7a1c8a52-5a0f-4a63-9c1e-0b6d1a2f3e4d';
const other = '7a1c8a52-5a0f-4a63-9c1e-0b6d1a2f3e4e';
const secret = 's'.repeat(43);
const key = 'A'.repeat(42);
const ends: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const end of ends.splice(0)) await end();
  vi.unstubAllGlobals();
});

/** The saved file itself, run by Node beside a service that only listens. */
async function run(wall?: string) {
  const heard: { pairing: string; call: unknown }[] = [];
  const service = createServer((req, res) => {
    if (wall) return void res.writeHead(302, { location: wall }).end();
    let text = '';
    req.on('data', (part) => (text += part));
    req.on('end', () => {
      const proof = assistantProof.parse(JSON.parse(text));
      const signed = Buffer.from(`assistant-job/v1\n${proof.pairing}\n${proof.at}\n${proof.body}`);
      const pub = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: proof.pairing }, format: 'jwk' });
      expect(verify(null, signed, pub, Buffer.from(proof.signature, 'base64url'))).toBe(true);
      heard.push({ pairing: proof.pairing, call: assistantCall.parse(JSON.parse(proof.body)) });
      res.setHeader('content-type', 'application/json').end('{"result":{"data":{"ok":false,"reason":"unavailable"}}}');
    });
  });
  service.listen(0, '127.0.0.1');
  await once(service, 'listening');
  const folder = await mkdtemp(join(tmpdir(), 'connector-'));
  const file = join(folder, 'intafaced.mjs');
  await writeFile(file, connector(`http://127.0.0.1:${(service.address() as AddressInfo).port}`, invite, secret));
  const program = spawn(process.execPath, [file], { stdio: ['pipe', 'pipe', 'pipe'] });
  ends.push(async () => {
    program.kill();
    service.close();
    await rm(folder, { recursive: true });
  });
  let shown = '';
  program.stderr.on('data', (part) => (shown += part));
  const lines = createInterface({ input: program.stdout })[Symbol.asyncIterator]();
  let id = 0;
  const ask = async (method: string, params: unknown = {}) => {
    program.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n');
    return JSON.parse((await lines.next()).value).result;
  };
  const call = async (name: string, args: unknown = {}) => {
    const reply = await ask('tools/call', { name, arguments: args });
    return { isError: reply.isError, says: JSON.parse(reply.content[0].text) };
  };
  return { heard, ask, call, shown: () => shown };
}

it('shows the same six words as the app and answers with the secret from its own file', { timeout: 60_000 }, async () => {
  const { heard, call, shown } = await run();
  const { says } = await call('access');
  await vi.waitFor(() => expect(heard.map((one) => one.call)).toContainEqual({ tool: 'hello', invite, secret }));
  const [first] = heard;
  if (!first) throw new Error('expected a call');
  expect(says.match).toBe(matching(invite, first.pairing));
  expect(says.match.split(' ')).toHaveLength(6);
  expect(shown()).toContain(says.match);
  expect(JSON.stringify(says)).not.toContain(secret);
});
// Catches: "No answer. Check this job in the app." behind a sign-in that only a browser passes, where the app never hears of it (#21597).
it('says that a sign-in stands in front of the address, and never follows it there', { timeout: 60_000 }, async () => {
  const login = vi.fn(),
    wall = createServer((_, res) => {
      login();
      res.end();
    }).listen(0, '127.0.0.1');
  await once(wall, 'listening');
  ends.push(async () => wall.close());
  const { call } = await run(`http://127.0.0.1:${(wall.address() as AddressInfo).port}/login`);
  for (const tool of ['access', 'status']) {
    const { isError, says } = await call(tool);
    expect(isError).toBe(true);
    expect(says.error).toContain('only a browser that has signed in');
  }
  expect(login).not.toHaveBeenCalled();
});
it('asks at the assistant’s own door, without this browser’s sign-in, whether one gets through', async () => {
  const door = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', door);
  const says = async (answer: Partial<Response>) => (door.mockResolvedValueOnce(answer as Response), way());
  expect(await says({ type: 'opaqueredirect', ok: false, status: 0 })).toBe('shut');
  expect(await says({ type: 'basic', ok: true, status: 200 })).toBe('open');
  expect(await says({ type: 'basic', ok: false, status: 503 })).toBe('unread');
  door.mockRejectedValueOnce(new TypeError('offline'));
  expect(await way()).toBe('unread');
  const [at, how] = door.mock.calls[0]!;
  expect(at).toBe('/api/identity/trpc/assistant.ask');
  expect(how).toMatchObject({ method: 'POST', credentials: 'omit', redirect: 'manual' });
  // The service takes its shape, and nobody signed it.
  expect(assistantProof.safeParse(JSON.parse(how?.body as string)).success).toBe(true);
});
it('takes only the tools it lists', { timeout: 60_000 }, async () => {
  const { heard, ask, call } = await run();
  const listed = (await ask('tools/list')).tools.map((tool: { name: string }) => tool.name);
  expect(listed.toSorted()).toEqual(['access', 'prepare_payment', 'prepare_run', 'status', 'test', 'watch']);
  for (const [name, args] of [
    ['hello', { invite: other, secret }],
    ['pair', {}],
    ['status', { tool: 'hello', invite: other, secret }],
  ] as const)
    expect(await call(name, args)).toMatchObject({ isError: true });
  await call('status');
  // Its own first hello, and the one tool that was asked for. They leave side by side.
  await vi.waitFor(() => expect(heard.length).toBeGreaterThan(1));
  const asked = heard.map((one) => JSON.stringify(one.call)).toSorted();
  expect(asked).toEqual([{ tool: 'hello', invite, secret }, { tool: 'status' }].map((one) => JSON.stringify(one)).toSorted());
});
it('describes each tool exactly as the service takes it', () => {
  for (const { shape } of assistantProposal.options) {
    const { tool: name, ...fields } = shape;
    const { $schema: _, ...said } = z.toJSONSchema(z.strictObject(fields));
    expect(tools.find((one) => one.name === name.value)?.inputSchema).toEqual(said);
  }
  const reads = tools.filter((one) => one.annotations.readOnlyHint).map(({ name, inputSchema }) => ({ name, inputSchema }));
  expect(reads).toEqual(
    ['access', 'status', 'watch'].map((name) => ({ name, inputSchema: { type: 'object', properties: {}, additionalProperties: false } })),
  );
});
it('makes its words from the whole key and the invitation', () => {
  const list = new Set(words);
  expect(list.size).toBe(2048);
  expect(new Set(words.map((word) => word.slice(0, 4))).size).toBe(2048);
  const said = matching(invite, key + 'A');
  expect(said.split(' ').every((word) => list.has(word))).toBe(true);
  expect(matching(invite, key + 'A')).toBe(said);
  // One sign at the end of the key, or of the invitation, changes them, and mostly every one of them.
  for (const changed of [matching(invite, key + 'E'), matching(other, key + 'A')]) {
    const same = changed.split(' ').filter((word, i) => word === said.split(' ')[i]);
    expect(same.length).toBeLessThan(2);
  }
});
it('saves the secret in the file only, and tells the service its hash', async () => {
  const saved: { name: string; blob: Blob }[] = [];
  let blob: Blob | undefined;
  vi.stubGlobal('window', { location: new URL('https://app.example.test/you') });
  vi.stubGlobal('document', {
    createElement: () => ({
      href: '',
      download: '',
      click() {
        if (blob) saved.push({ name: this.download, blob });
      },
    }),
  });
  vi.spyOn(URL, 'createObjectURL').mockImplementation((one) => {
    blob = one as Blob;
    return 'blob:connector';
  });
  const asked: AssistantDecision[] = [];
  const decide = async (input: AssistantDecision) => {
    asked.push(input);
    return { ok: true as const, job: null, invite: { id: invite, until: new Date(Date.now() + 300_000).toISOString(), pairing: null } };
  };
  const first = await begin({ decide });
  const second = await begin({ decide });
  first?.save();
  second?.save();
  const secrets = await Promise.all(saved.map(async (one) => /"secret":"([\w-]{43})"/.exec(await one.blob.text())?.[1] ?? ''));
  expect(new Set(secrets).size).toBe(2);
  expect(asked).toEqual(secrets.map((one) => ({ action: 'invite', claim: createHash('sha256').update(one).digest('base64url') })));
  for (const one of secrets) expect(JSON.stringify([first, asked, saved.map((file) => file.name)])).not.toContain(one);
  expect(await begin({ decide: async () => ({ ok: false, reason: 'unavailable' }) })).toBeNull();
  vi.stubGlobal('window', { location: new URL('http://app.example.test/you') });
  expect(await begin({ decide })).toBeNull();
  vi.restoreAllMocks();
});
