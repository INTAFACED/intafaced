export const TRADE_ERRORS_PATH = '/developers/errors' as const;

export function tradeErrorDocsLink(intafacedCode: string): string {
  return `${TRADE_ERRORS_PATH}#${intafacedCode}`;
}
