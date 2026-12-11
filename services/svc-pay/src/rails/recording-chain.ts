import path from 'node:path';
import { isExplicitDevOrTest } from '@intafaced/config';
import type { ChainSendLookup, ChainSendPeek, ChainSendRequest, ConfirmedTransfer, CryptoChainPort, SendDepth } from './chain-port.js';
import { railRecorder, type RailRecorder } from './test-rail-records.js';

const PAY_TEST_RAIL_RECORDS_DIR_ENV = 'PAY_TEST_RAIL_RECORDS_DIR';

const RECORDED_CHAIN_RAIL = 'crypto-native';

class RecordingChain implements CryptoChainPort {
  readonly posture: CryptoChainPort['posture'];
  readonly description: string;

  constructor(
    private readonly inner: CryptoChainPort,
    private readonly records: RailRecorder,
  ) {
    this.posture = inner.posture;
    this.description = `${inner.description}; keeps its TEST rail records`;
  }

  acceptanceAddress(paymentId: string, assetId: string): Promise<string> {
    return this.inner.acceptanceAddress(paymentId, assetId);
  }

  watchAddress(paymentId: string, assetId: string, address: string): Promise<string> {
    return this.inner.watchAddress(paymentId, assetId, address);
  }

  inboundTransfer(address: string): Promise<ConfirmedTransfer | null> {
    return this.inner.inboundTransfer(address);
  }

  inboundTransfers(address: string): Promise<readonly ConfirmedTransfer[]> {
    return this.inner.inboundTransfers(address);
  }

  ping(): Promise<void> {
    return this.inner.ping();
  }

  sendDepth(idempotencyKey: string): Promise<SendDepth> {
    return this.inner.sendDepth(idempotencyKey);
  }

  async send(request: ChainSendRequest): Promise<{ txHash: string }> {
    const key = recordKey(request.idempotencyKey);
    if ((await this.records.has(key)) && (await this.inner.lookupSend(request.idempotencyKey)).state !== 'sent') {
      throw new Error(`${key} is recorded as sent before this chain's memory began; it is not sent again`);
    }
    const sent = await this.inner.send(request);
    await this.records.record(sentMovement(request.idempotencyKey, request.assetId, request.amount));
    return sent;
  }

  async lookupSend(idempotencyKey: string): Promise<ChainSendLookup> {
    const found = await this.inner.lookupSend(idempotencyKey);
    if (found.state === 'sent' && found.assetId !== null && found.amount !== null) {
      await this.records.record(sentMovement(idempotencyKey, found.assetId, found.amount));
    }
    if (found.state === 'not_sent' && (await this.records.has(recordKey(idempotencyKey)))) return { state: 'unknown' };
    return found;
  }

  async peekSend(idempotencyKey: string): Promise<ChainSendPeek> {
    const found = await this.inner.peekSend(idempotencyKey);
    if (found.state === 'sent' && found.assetId !== null && found.amount !== null) {
      await this.records.record(sentMovement(idempotencyKey, found.assetId, found.amount));
    }
    if (found.state === 'none' && (await this.records.has(recordKey(idempotencyKey)))) return { state: 'unknown' };
    return found;
  }
}

const recordKey = (idempotencyKey: string) => `send:${idempotencyKey}`;

const sentMovement = (idempotencyKey: string, assetId: string, amount: bigint) => ({
  key: recordKey(idempotencyKey),
  direction: 'out' as const,
  assetId,
  amount,
});

class TestRailRecordsRefusedError extends Error {
  readonly code = 'pay.test_rail_records_refused';
  constructor(message: string) {
    super(message);
    this.name = 'TestRailRecordsRefusedError';
  }
}

export function recordingChainFor(chain: CryptoChainPort, env: Record<string, string | undefined> = process.env): CryptoChainPort {
  const dir = env[PAY_TEST_RAIL_RECORDS_DIR_ENV]?.trim();
  if (!dir) return chain;
  if (!isExplicitDevOrTest(env.APP_ENV) || env.NODE_ENV === 'production') {
    throw new TestRailRecordsRefusedError(
      `${PAY_TEST_RAIL_RECORDS_DIR_ENV} is the local-test stack's records folder; it is set only with APP_ENV exactly dev or test`,
    );
  }
  if (!path.isAbsolute(dir)) {
    throw new TestRailRecordsRefusedError(`${PAY_TEST_RAIL_RECORDS_DIR_ENV} must be an absolute path`);
  }
  if (chain.posture !== 'sandbox') {
    throw new TestRailRecordsRefusedError(
      `${PAY_TEST_RAIL_RECORDS_DIR_ENV} keeps records for the TEST chain only; this chain is ${chain.posture}`,
    );
  }
  return new RecordingChain(chain, railRecorder(dir, RECORDED_CHAIN_RAIL));
}
