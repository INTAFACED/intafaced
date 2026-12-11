import 'server-only';
import { BANK_OPS_FRAUD_PREVIEW, type FraudPreviewView } from '@intafaced/contracts/bank-credit-preview-procedures';
import { edgeCall, parseWith, partFrom, type Part } from '@/lib/desk';
import { treasuryReadTransport } from '@/lib/ledger';

export type FraudPreview = FraudPreviewView;

export async function readFraudPreview(): Promise<Part<FraudPreview>> {
  const transport = treasuryReadTransport();
  const result =
    'reason' in transport
      ? ({ kind: 'unavailable', uncertain: false, requestId: null } as const)
      : await edgeCall(
          transport,
          BANK_OPS_FRAUD_PREVIEW.module,
          BANK_OPS_FRAUD_PREVIEW.path,
          'GET',
          undefined,
          parseWith(BANK_OPS_FRAUD_PREVIEW.output),
        );
  return partFrom(result, (d) => d, {
    service: 'svc-bank',
    forbiddenMessage: 'svc-bank did not accept the console treasury credential for the fraud preview. Reading needs admin:treasury.',
  });
}
