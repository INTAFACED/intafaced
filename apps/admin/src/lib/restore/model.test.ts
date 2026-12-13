import { describe, expect, it } from 'vitest';
import { RESTORE_SERVICES as CONTRACT_SERVICES, RESTORE_STEPS as CONTRACT_STEPS } from '@intafaced/contracts';
import { DISAGREE_WORDS, RESTORE_SERVICES, RESTORE_STEPS, SERVICE_LABEL, STEP_LABEL } from './model';

describe('restore model', () => {
  it('repeats the contracts lists exactly and words every entry', () => {
    expect([...RESTORE_STEPS]).toEqual([...CONTRACT_STEPS]);
    expect([...RESTORE_SERVICES]).toEqual([...CONTRACT_SERVICES]);
    for (const s of RESTORE_STEPS) expect(STEP_LABEL[s]).toBeTruthy();
    for (const s of RESTORE_SERVICES) expect(SERVICE_LABEL[s]).toBeTruthy();
    expect(Object.keys(DISAGREE_WORDS).sort()).toEqual([
      'cutoff_invalid',
      'integrity_differs',
      'position_differs',
      'read_missing',
      'stamp_missing',
      'written_after_cutoff',
    ]);
  });
});
