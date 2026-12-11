const logged = new Set<string>();

export function logCopyResidual(code: string, residual: string): void {
  if (!residual || logged.has(code)) return;
  logged.add(code);
  process.stderr.write(`${JSON.stringify({ level: 'warn', msg: 'trade.copy.residual', code, residual })}\n`);
}
