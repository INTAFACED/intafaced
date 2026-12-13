import { describeCapturePolicy } from './capture-policy.js';
import { describeIngestCaptureLakeBatch } from './ingest-capture-lake-batch.js';
import { describeDataLakeRetention } from './retention-policy.js';
import { describeQuantSurfaceRefuse } from './quant-surface-refuse.js';

export type DataLakeStage1Summary = {
  readonly capture: ReturnType<typeof describeCapturePolicy>;
  readonly batch: ReturnType<typeof describeIngestCaptureLakeBatch>;
  readonly retention: ReturnType<typeof describeDataLakeRetention>;
  readonly quantSurface: ReturnType<typeof describeQuantSurfaceRefuse>;
};

export function describeDataLakeStage1(env: NodeJS.ProcessEnv = process.env): DataLakeStage1Summary {
  return {
    capture: describeCapturePolicy(),
    batch: describeIngestCaptureLakeBatch(env),
    retention: describeDataLakeRetention(env),
    quantSurface: describeQuantSurfaceRefuse(),
  };
}
