import { describe, expect, it } from 'vitest';
import { EDGE_PRINCIPAL_REFUSE_CODE, EDGE_SECRET_ONLY_ISSUE, EdgePostureError } from './edge-posture.js';

describe('edge posture refusal (#12633)', () => {
  it('names the code, the environment and the fix', () => {
    const e = new EdgePostureError('prod');
    expect(e.code).toBe(EDGE_PRINCIPAL_REFUSE_CODE);
    expect(e.message).toContain('APP_ENV=prod');
    expect(e.issues).toEqual([EDGE_SECRET_ONLY_ISSUE]);
    expect(new EdgePostureError(null).message).toContain('APP_ENV=<unset>');
  });
});
