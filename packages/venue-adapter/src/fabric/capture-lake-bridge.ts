import {
  CaptureLog,
  ingestCaptureLakeBatch,
  type IngestCaptureLakeBatchResult,
  ingestCaptureLakeRecord,
  ingestCaptureLakeRecords,
  type CaptureLakeRecord,
  type IngestCaptureLakeOptions,
} from '@intafaced/connect-data-lake';
import type { CaptureLake, CaptureRecord } from './capture-lake.js';

function fabricRecordToConnectLakeRecord(record: CaptureRecord): CaptureLakeRecord {
  if (record.kind === 'hole') {
    return {
      kind: 'hole',
      venueId: record.venueId,
      symbol: record.symbol,
      capturedAt: record.capturedAt,
      reason: record.reason,
      detail: record.detail,
    };
  }

  const { snapshot } = record;
  return {
    kind: 'book',
    venueId: record.venueId,
    symbol: record.symbol,
    capturedAt: record.capturedAt,
    snapshot: {
      venueId: snapshot.venueId,
      symbol: snapshot.symbol,
      sequence: snapshot.sequence,
      sequenced: snapshot.sequenced,
      observedAt: snapshot.observedAt,
      bids: snapshot.bids,
      asks: snapshot.asks,
    },
  };
}

export function ingestFabricCaptureRecord(
  log: CaptureLog,
  record: CaptureRecord,
  options: IngestCaptureLakeOptions = {},
): ReturnType<typeof ingestCaptureLakeRecord> {
  return ingestCaptureLakeRecord(log, fabricRecordToConnectLakeRecord(record), options);
}

export function drainFabricCaptureLakeToLog(
  lake: CaptureLake,
  log: CaptureLog,
  options: IngestCaptureLakeOptions = {},
): ReturnType<typeof ingestCaptureLakeRecords> {
  return ingestCaptureLakeRecords(log, lake.records().map(fabricRecordToConnectLakeRecord), options);
}

export async function drainFabricCaptureLakeToPersistence(
  lake: CaptureLake,
  env: NodeJS.ProcessEnv = process.env,
  options: IngestCaptureLakeOptions = {},
): Promise<IngestCaptureLakeBatchResult> {
  const log = new CaptureLog();
  drainFabricCaptureLakeToLog(lake, log, options);
  return ingestCaptureLakeBatch(log, [], env);
}

export { fabricRecordToConnectLakeRecord };
