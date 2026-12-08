import { describe, expect, it } from 'vitest';
import { EDGE_QUANT_COMPOSITE_HONESTY_DOOR, EDGE_QUANT_SURFACE_RENDER_DOOR } from '@intafaced/connect-data-lake';
import { QUANT_COMPOSITE_HONESTY_PATH } from './quant-composite-honesty-door.js';
import { describeQuantHonestyDoorStatus } from './quant-honesty-status.js';
import { QUANT_SURFACE_RENDER_PATH } from './quant-surface-render-door.js';

describe('quant honesty door status — data-lake path alignment (D39)', () => {
  it('edge door paths match connect.data-lake stage1 board constants', () => {
    const status = describeQuantHonestyDoorStatus();
    expect(status.edgeDoorPathsAlignedWithDataLake).toBe(true);
    expect(QUANT_SURFACE_RENDER_PATH).toBe(EDGE_QUANT_SURFACE_RENDER_DOOR);
    expect(QUANT_COMPOSITE_HONESTY_PATH).toBe(EDGE_QUANT_COMPOSITE_HONESTY_DOOR);
  });
});
