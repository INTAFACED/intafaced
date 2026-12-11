import { describe, expect, it } from 'vitest';
// @ts-expect-error the scaffold is plain JavaScript run by node
import { parseArgs } from '../bin/slice-new.mjs';


describe('slice:new', () => {



  it('refuses a scope packages/auth does not have, and takes one it does', () => {
    expect(() => parseArgs(['--service', 'svc-execution', '--name', 'x-y', '--slice', 'S'])).toThrow(/execution:read is not a scope/);
    expect(parseArgs(['--service', 'svc-quant', '--name', 'x-y', '--slice', 'S', '--scope', 'trade'])).toMatchObject({ scope: 'trade' });
  });




});
