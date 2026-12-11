import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { composeServiceBlock } from '@intafaced/config/compose';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');

function tradeComposeBlock(): string {
  const compose = readFileSync(join(ROOT, 'docker-compose.apps.yml'), 'utf8');
  return composeServiceBlock(compose, 'svc-trade');
}

export function copyOwnerLawComposeGapsClosed(): boolean {
  const block = tradeComposeBlock();
  return (
    /TRADE_COPY_FEE_SHARE_LAW:\s*\$\{TRADE_COPY_FEE_SHARE_LAW:-\}/.test(block) &&
    /TRADE_COPY_JURISDICTION_LAW:\s*\$\{TRADE_COPY_JURISDICTION_LAW:-\}/.test(block)
  );
}
