const TOKEN_LEDGER_UNWIRED = 'token.ledger_unwired' as const;
const TOKEN_LEDGER_UNPROBED = 'token.ledger_unprobed' as const;

export type TokenLedgerReadyHonesty =
  | { readonly status: 'absent'; readonly code: typeof TOKEN_LEDGER_UNWIRED }
  | { readonly status: 'configured'; readonly code: typeof TOKEN_LEDGER_UNPROBED };

function tokenLedgerReadyHonesty(ledgerUrl: string | undefined | null): TokenLedgerReadyHonesty {
  if (typeof ledgerUrl !== 'string' || ledgerUrl.trim().length === 0) {
    return { status: 'absent', code: TOKEN_LEDGER_UNWIRED };
  }
  return { status: 'configured', code: TOKEN_LEDGER_UNPROBED };
}

export type TokenReadyHonesty = {
  readonly ready: true;
  readonly ledger: TokenLedgerReadyHonesty;
};

export function tokenReadyHonesty(ledgerUrl: string | undefined | null): TokenReadyHonesty {
  return { ready: true, ledger: tokenLedgerReadyHonesty(ledgerUrl) };
}
