import { describe, expect, it } from 'vitest';
import { ChainUnavailableError, classifyChainError } from './availability.js';

function connectionRefused(): Error {
  const root = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:8545'), { code: 'ECONNREFUSED' });
  const transport = Object.assign(new Error('HTTP request failed.'), { name: 'HttpRequestError', cause: root });
  return Object.assign(new Error('Details: connect ECONNREFUSED'), { name: 'CallExecutionError', cause: transport });
}

describe('classifying a failed chain read', () => {
  it('calls a refused connection unreachable, and names the endpoint only in the operator detail', () => {
    const err = classifyChainError(connectionRefused(), 'sessionOf', 'http://localhost:8545');
    expect(err).toBeInstanceOf(ChainUnavailableError);
    expect(err.code).toBe('protocol.chain_unreachable');
    expect(err.message).toBe('The chain connection is not available right now.');
    expect(err.message).not.toContain('localhost');
    expect(err.message).not.toContain('SOCKET');
    expect(err.operatorDetail).toContain('http://localhost:8545');
    expect(err.operatorDetail).toContain('sessionOf');
  });

  it.each(['ENOTFOUND', 'ETIMEDOUT', 'ECONNRESET', 'UND_ERR_CONNECT_TIMEOUT'])('treats %s on the cause chain as unreachable', (code) => {
    const root = Object.assign(new Error('socket'), { code });
    const wrapped = Object.assign(new Error('outer'), { cause: root });
    expect(classifyChainError(wrapped, 'isDeployed', 'http://rpc').code).toBe('protocol.chain_unreachable');
  });

  it('classifies an unrecognised error as unreachable rather than inventing success', () => {
    const err = classifyChainError(new Error('something odd'), 'poolReserves', 'http://rpc.example');
    expect(err.code).toBe('protocol.chain_unreachable');
    expect(err.message).not.toContain('something odd');
    expect(err.operatorDetail).toContain('something odd');
    expect(err.operatorDetail).toContain('http://rpc.example');
  });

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
