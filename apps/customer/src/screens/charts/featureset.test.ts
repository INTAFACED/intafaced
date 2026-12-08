import { describe, expect, it } from 'vitest';
import { FEATURESETS, styleOnDesk } from './featureset';

describe('chart options per desk', () => {
  it("gives a desk a template's style only when the desk draws it", () => {
    expect(styleOnDesk(FEATURESETS.workbench, 'heikin-ashi', 'candles')).toBe('heikin-ashi');
    expect(styleOnDesk(FEATURESETS['spot-desk'], 'heikin-ashi', 'line')).toBe('line');
    expect(styleOnDesk(FEATURESETS['spot-desk'], 'candles', 'line')).toBe('candles');
  });
});
