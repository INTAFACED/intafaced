type OmsTcaClaimRefuseReason = 'tca_claim_unset';

export type OmsTcaClaimRefusal = {
  readonly ok: false;
  readonly reason: OmsTcaClaimRefuseReason;
  readonly detail: string;
};

function refuseUnset(detail: string): OmsTcaClaimRefusal {
  return { ok: false, reason: 'tca_claim_unset', detail };
}

function setText(raw: string | boolean | null | undefined): string | null {
  if (raw === undefined || raw === null || raw === false) return null;
  if (raw === true) return 'retained';
  const text = raw.trim();
  return text.length === 0 ? null : text;
}

export function refuseUnsetTcaClaim(input: {
  readonly ownerBenchmark?: string | null;
  readonly retainedMarketData?: string | boolean | null;
}): OmsTcaClaimRefusal | { readonly ok: true; readonly ownerBenchmark: string } {
  const benchmark = setText(input.ownerBenchmark);
  if (!benchmark) {
    return refuseUnset('owner TCA benchmark is unset — refusing rather than inventing a beat-VWAP');
  }
  const retained = setText(input.retainedMarketData);
  if (!retained) {
    return refuseUnset('retained market data is unset — refusing rather than inventing a beat-VWAP');
  }
  const cls = benchmark.toLowerCase();
  if (cls === 'false' || cls === '0' || cls === 'off' || cls === 'unset' || cls === 'invented') {
    return refuseUnset('owner TCA benchmark is unset — refusing rather than inventing a beat-VWAP');
  }
  return { ok: true, ownerBenchmark: benchmark };
}
