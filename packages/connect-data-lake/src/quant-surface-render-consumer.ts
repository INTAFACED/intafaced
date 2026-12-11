import { refuseQuantSurfaceRender, type QuantSurfaceAllow, type QuantSurfaceRefuse } from './quant-surface-refuse.js';
import type { QuantSurfaceRenderInput } from './quant-honesty-mount.js';

export type QuantSurfaceRenderDecision = QuantSurfaceAllow | QuantSurfaceRefuse;

export function evaluateQuantSurfaceRender(input: QuantSurfaceRenderInput): QuantSurfaceRenderDecision {
  return refuseQuantSurfaceRender(input);
}

export function describeQuantSurfaceRenderConsumer() {
  return {
    consumerWired: true as const,
    inventsFraming: false as const,
    usesRefuseQuantSurfaceRender: true as const,
  };
}
