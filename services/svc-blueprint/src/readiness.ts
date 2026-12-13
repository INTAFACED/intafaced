import type { CardRenderer } from './card/card-renderer.js';
import { isUsable, type NeuralEngineClient } from './engine/neural-engine.js';

export function blueprintReadiness(input: {
  engine: NeuralEngineClient;
  engineMode: 'http' | 'mock';
  cardRenderer: Pick<CardRenderer, 'id'>;
  cardRendererConfigured: boolean;
  now?: Date;
}): {
  ready: true;
  engine: { id: string; usable: boolean; mode: 'http' | 'mock' };
  cardRenderer: { id: string; configured: boolean };
} {
  return {
    ready: true,
    engine: {
      id: input.engine.id,
      usable: isUsable(input.engine, input.now),
      mode: input.engineMode,
    },
    cardRenderer: {
      id: input.cardRenderer.id,
      configured: input.cardRendererConfigured,
    },
  };
}
