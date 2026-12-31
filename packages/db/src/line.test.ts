import postgres from 'postgres';
import { afterEach, expect, it, vi } from 'vitest';
import { overSafeLine, sslFor } from './line.js';

/** The real driver reads the address. It connects only when something is asked, so nothing here goes anywhere. */
const open = (address: string, env: Record<string, string> = {}, options: postgres.Options<{}> = {}) =>
  overSafeLine(postgres(address, { infer: true, ...options }), env);
const warned = vi.spyOn(process, 'emitWarning').mockImplementation(() => undefined);
afterEach(() => warned.mockClear());
const said = () => warned.mock.calls.map(([text]) => String(text));

it('on this machine the line may be open', () => {
  for (const address of [
    'postgres://a:b@localhost:5432/x',
    'postgres://a:b@LOCALHOST/x',
    'postgres://a:b@127.0.0.1/x',
    'postgres://a:b@[::1]:5432/x',
    'postgres://a:b@/x?host=/var/run/postgresql',
  ])
    expect(() => open(address), address).not.toThrow();
  expect(said()).toEqual([]);
});

it('to another machine only an encrypted one, also inside our own network, and the message says what to do', () => {
  for (const address of [
    'postgres://a:b@postgres:5432/x',
    'postgres://a:b@10.0.0.7/x',
    'postgres://a:b@localhost.example.com/x',
    'postgres://a:b@127.0.0.1,db2/x',
    'postgres://a:b@localhost/x?host=db2',
    'postgres://a:b@postgres/x?sslmode=disable',
    'postgres://a:b@postgres/x?ssl=false',
    // These two go on without encryption when the server says that it has none.
    'postgres://a:b@postgres/x?sslmode=prefer',
    'postgres://a:b@postgres/x?sslmode=allow',
  ])
    expect(() => open(address), address).toThrow(
      /^This service does not start: its database is on another machine, .* not encrypted\. Either .*sslmode=verify-full.* Or, .*DATABASE_WITHOUT_ENCRYPTION=/,
    );
  // Which machine, and nothing else of the address.
  let text = '';
  try {
    open('postgres://somebody:secret@postgres:5439/books?application_name=mine');
  } catch (err) {
    text = String((err as Error).stack);
  }
  expect(text).toContain('another machine, "postgres"');
  expect(text).not.toMatch(/secret|somebody|5439|books|mine/);
  expect(() => open('postgres://a:b@postgres/x?sslmode=verify-full')).not.toThrow();
  expect(() => open('postgres://a:b@postgres/x', {}, { ssl: { ca: 'x' } })).not.toThrow();
  expect(said()).toEqual([]);
  // Encrypted, but anybody could answer there. That is said and not refused.
  open('postgres://a:b@postgres/x?sslmode=require');
  open('postgres://a:b@postgres/x', {}, { ssl: 'require' });
  expect(said()).toEqual([expect.stringContaining('nobody checks who answers there')]);
});

it('an open line needs the name of the machine, and is said at the start', () => {
  const address = 'postgres://a:b@postgres/x';
  for (const not of ['', 'true', '1', '*', 'other', 'postgres2'])
    expect(() => open(address, { DATABASE_WITHOUT_ENCRYPTION: not }), not).toThrow('another machine');
  open(address, { DATABASE_WITHOUT_ENCRYPTION: 'other, postgres' });
  open(address, { DATABASE_WITHOUT_ENCRYPTION: 'postgres' });
  expect(said()).toEqual([expect.stringContaining('"postgres" is not encrypted')]);
  expect(() => open('postgres://a:b@postgres,db2/x', { DATABASE_WITHOUT_ENCRYPTION: 'postgres' })).toThrow('"db2"');
});

it('DATABASE_SSL never makes a line weaker than its address asks for, nor the other way round', () => {
  const ssl = (address: string, wanted: boolean) => postgres(address, { infer: true, ...sslFor(address, wanted) }).options.ssl;
  expect([ssl('postgres://a:b@db/x', false), ssl('postgres://a:b@db/x', true)]).toEqual([false, 'require']);
  for (const wanted of [true, false]) {
    expect(ssl('postgres://a:b@db/x?sslmode=verify-full', wanted)).toBe('verify-full');
    expect(ssl('postgres://a:b@db/x?application_name=x&sslrootcert=system', wanted)).toBe('verify-full');
  }
});
