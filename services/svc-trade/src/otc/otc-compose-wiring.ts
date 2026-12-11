import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { composeServiceBlock } from '@intafaced/config/compose';

export function otcDeskLawComposeWired(): boolean {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
  const block = composeServiceBlock(readFileSync(join(root, 'docker-compose.apps.yml'), 'utf8'), 'svc-trade');
  return /TRADE_OTC_DESK_LAW:\s*\$\{TRADE_OTC_DESK_LAW:-\}/.test(block);
}
