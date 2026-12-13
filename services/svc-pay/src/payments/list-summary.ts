export interface PaymentListSummary {
  matchedCount: string;
  succeededCount: string;
  failedCount: string;
  finishedCount: string;
  successRate: string | null;
}

function paymentListSummary(matched: bigint, succeeded: bigint, failed: bigint): PaymentListSummary {
  if (matched < 0n || succeeded < 0n || failed < 0n || succeeded + failed > matched) {
    throw new Error('payment list counts are inconsistent');
  }
  const finished = succeeded + failed;
  const successRate = finished === 0n ? null : ((succeeded * 100n + finished / 2n) / finished).toString();
  return {
    matchedCount: matched.toString(),
    succeededCount: succeeded.toString(),
    failedCount: failed.toString(),
    finishedCount: finished.toString(),
    successRate,
  };
}

const COUNT = /^(?:0|[1-9]\d*)$/;

export function paymentListSummaryFromText(matched: string, succeeded: string, failed: string): PaymentListSummary {
  if (!COUNT.test(matched) || !COUNT.test(succeeded) || !COUNT.test(failed)) {
    throw new Error('payment list count was not an integer');
  }
  return paymentListSummary(BigInt(matched), BigInt(succeeded), BigInt(failed));
}
