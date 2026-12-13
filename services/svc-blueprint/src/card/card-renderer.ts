import type { CardRaster, CardSize } from '@intafaced/contracts';

export interface CardRenderer {
  readonly id: string;

  rasterize(request: CardRasterizeRequest): Promise<CardRaster>;
}

export interface CardRasterizeRequest {
  readonly svg: string;
  readonly size: CardSize;
  readonly width: number;
  readonly height: number;
  readonly blueprintId: string;
}

export class UnconfiguredCardRenderer implements CardRenderer {
  readonly id = 'card-renderer-unconfigured';

  async rasterize(): Promise<CardRaster> {
    return {
      status: 'unavailable',
      code: 'blueprint.card_renderer_unconfigured',
      reason: 'No card renderer is configured for this deployment — set BLUEPRINT_CARD_RENDERER_URL. The vector card is unaffected.',
    };
  }
}
