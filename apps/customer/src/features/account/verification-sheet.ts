import { useState } from 'react';

const SHEETS = ['request', 'records', 'trading', 'restrictions', 'poa', 'guided', 'selfie'] as const;
type VerificationSheet = (typeof SHEETS)[number];

function opened(): VerificationSheet | null {
  const named = SHEETS.find((sheet) => `#${sheet}` === window.location.hash);
  if (named) return named;
  return new URLSearchParams(window.location.search).has('handoff') ? 'selfie' : null;
}

function showInAddress(sheet: VerificationSheet | null) {
  const hash = sheet ? `#${sheet}` : '';
  if (window.location.hash !== hash)
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}${hash}`);
}

export function useVerificationSheet() {
  const [sheet, setSheet] = useState<VerificationSheet | null>(opened);
  const show = (next: VerificationSheet | null) => {
    showInAddress(next);
    setSheet(next);
  };
  const door = (name: VerificationSheet) => (open: boolean) => {
    if (open) show(name);
    else if (sheet === name) show(null);
  };
  return { sheet, door, close: () => setSheet(null) };
}
