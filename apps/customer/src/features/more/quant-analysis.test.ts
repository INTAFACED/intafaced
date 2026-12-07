import { describe, expect, it } from 'vitest';
import { draftStrategyNames } from './quant-analysis';
import { emptyDraft } from './quant-draft';

describe('Quant analysis labels', () => {
  it('offers only a named local draft as a strategy', () => {
    expect(draftStrategyNames(null)).toEqual([]);
    expect(draftStrategyNames(emptyDraft())).toEqual([]);
    expect(draftStrategyNames({ ...emptyDraft(), name: '   ' })).toEqual([]);
    expect(draftStrategyNames({ ...emptyDraft(), name: ' Momentum ' })).toEqual(['Momentum']);
  });
});
