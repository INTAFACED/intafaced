class SettlementAssetsConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SettlementAssetsConfigError';
  }
}

const ASSET_ID = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,14}[A-Za-z0-9])?$/;

export function parseSettlementAssets(raw: string | undefined): readonly string[] | null {
  const text = raw?.trim() ?? '';
  if (text === '') return null;
  const out: string[] = [];
  for (const part of text.split(',')) {
    const asset = part.trim();
    if (!ASSET_ID.test(asset)) {
      throw new SettlementAssetsConfigError(`PAY_SETTLEMENT_ASSETS has a malformed asset id "${asset}"`);
    }
    if (out.includes(asset)) throw new SettlementAssetsConfigError(`PAY_SETTLEMENT_ASSETS names "${asset}" twice`);
    out.push(asset);
  }
  return Object.freeze(out);
}
