import { expect, it } from 'vitest';
import { approved, localRail } from './approved.js';
it('only an explicit local stand-in can receive instructions', () => {
  expect(approved).toEqual([]);
  const local = 'http://127.0.0.1:4063';
  expect(localRail('stand-in', local).origin).toBe(local);
  const disguised = new URL('http://invalid.example');
  disguised.username = new URL(local).hostname;
  disguised.password = new URL(local).port;
  for (const address of ['https://example.org', 'http://127.0.0.1:1234/path', 'http://example.org@127.0.0.1:1234', disguised.href]) {
    expect(() => localRail('stand-in', address)).toThrow();
  }
  expect(() => localRail('', local)).toThrow();
});
