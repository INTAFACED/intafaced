import { CaptureLog, type CaptureRecord } from './capture.js';
import { ingestCaptureLakeRecords, type CaptureLakeRecord, type IngestCaptureLakeOptions } from './capture-lake-consumer.js';
import { flushCaptureLogToPersistenceSink, type PersistenceSinkResult } from './persistence-sink.js';

export type IngestCaptureLakeBatchResult = {
  readonly ingested: readonly CaptureRecord[];
  readonly persistence: PersistenceSinkResult;
};

export type IngestCaptureLakeBatchSummary = ReturnType<typeof describeIngestCaptureLakeBatch>;

export function describeIngestCaptureLakeBatch(env: NodeJS.ProcessEnv = process.env) {
  const tsdbUrl = env.CONNECT_DATA_LAKE_TSDB_URL?.trim() ?? '';
  const retentionDays = env.CONNECT_DATA_LAKE_RETENTION_DAYS?.trim() ?? '';
  const persistenceEnvComplete = tsdbUrl.length > 0 && retentionDays.length > 0;
  return {
    ingestsFabricRecords: true as const,
    evaluatesPersistenceGate: true as const,
    writesTsdbWhenOwnerWired: true as const,
    persistenceEnvComplete,
    captureLogOnly: !persistenceEnvComplete,
  };
}

export async function ingestCaptureLakeBatch(
  log: CaptureLog,
  records: readonly CaptureLakeRecord[],
  env: NodeJS.ProcessEnv = process.env,
  options: IngestCaptureLakeOptions = {},
  deps: Parameters<typeof flushCaptureLogToPersistenceSink>[2] = {},
): Promise<IngestCaptureLakeBatchResult> {
  const ingested = ingestCaptureLakeRecords(log, records, options);
  const persistence = await flushCaptureLogToPersistenceSink(log.records(), env, deps);
  return { ingested, persistence };
}
