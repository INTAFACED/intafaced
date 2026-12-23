import { describe, expect, it } from 'vitest';
import { classifyChainError } from './availability.js';

function connectionRefused(): Error {
  const root = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:8545'), { code: 'ECONNREFUSED' });
  const transport = Object.assign(new Error('HTTP request failed.'), { name: 'HttpRequestError', cause: root });
  return Object.assign(new Error('Details: connect ECONNREFUSED'), { name: 'CallExecutionError', cause: transport });
}

describe('classifying a failed chain read', () => {
  it('keeps a redacted cause so a logged error cannot carry the endpoint secret', () => {
    const root = connectionRefused();
    const SECRET = 'fk_test_secret_key';
    const rpc = `http://user:${SECRET}@rpc.example/v1/${SECRET}?apikey=fk_test_query_key`;
    const err = classifyChainError(root, 'sessionOf', rpc);
    expect(err.cause).not.toBe(root);
    expect((err.cause as Error).message).not.toContain('fk_test_secret_key');
    expect((err.cause as Error).message).not.toContain('fk_test_query_key');
    expect(err.operatorDetail).toContain('http://rpc.example');
    expect(err.operatorDetail).not.toContain('fk_test_secret_key');
    expect(err.operatorDetail).not.toContain('fk_test_query_key');
    expect(err.message).not.toContain('SOCKET');
  });
});
