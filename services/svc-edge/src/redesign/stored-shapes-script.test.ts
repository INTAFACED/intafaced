import { describe, expect, it } from 'vitest';
// @ts-expect-error -- a plain script with no types: what it writes is checked here
import { build, shapeOf } from '../../scripts/stored-shapes.mjs';

describe('the stored-shapes script', () => {
  it('writes names and JSON types, never a value', () => {
    const text = JSON.stringify({ id: 'TEST-secret-id', n: 3, ok: true, none: null, list: ['TEST'], nested: { a: 'TEST' } });
    const shape = shapeOf(text);
    expect(shape).toEqual({
      body: 'object',
      fields: { id: 'string', n: 'number', ok: 'boolean', none: 'null', list: 'array', nested: 'object' },
    });
    expect(JSON.stringify(shape)).not.toContain('TEST');
  });

  it('an empty stored body has no fields; a backend-only route keeps its recorded status and no fields', () => {
    const manifest = JSON.stringify({ normalized_result: { tools: [{ name: 'get_teapot', statuses: [418] }] } });
    const read = (path: string) => (path.endsWith('manifest.json') ? manifest : '');
    expect(
      build(
        [
          { route: 'GET /empty', standIn: 'empty.json' },
          { route: 'GET /teapot', backendTool: 'get_teapot' },
        ],
        read,
      ),
    ).toEqual({
      'GET /empty': { status: 200, body: 'empty', fields: {} },
      'GET /teapot': { status: 418, body: 'unrecorded', fields: null },
    });
  });
});
