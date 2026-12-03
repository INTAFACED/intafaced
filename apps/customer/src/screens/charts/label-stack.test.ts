import { describe, expect, it } from 'vitest';
import { stackLabels } from './label-stack';

const stacked = (at: number[], centre: number, height = 300) => {
  const labels = at.map((one) => ({ at: one, y: 0 }));
  stackLabels(labels, { height, labelHeight: 17, centre });
  return labels.map((l) => l.y);
};

describe('the price scale’s label stack', () => {
  it('leaves labels apart where their prices are', () => expect(stacked([50, 100, 200], 100)).toEqual([50, 100, 200]));

  it('moves close labels off the centre one, up above it and down below it', () =>
    expect(stacked([100, 95, 105, 110], 100)).toEqual([100, 83, 117, 134]));

  it('keeps a label at the pane’s edge whole', () => expect(stacked([2, 150, 299], 150)).toEqual([8, 150, 292]));

  it('moves the whole run back when its last label would leave the pane', () =>
    expect(stacked([270, 271, 272], 270)).toEqual([257.5, 274.5, 291.5]));
});
