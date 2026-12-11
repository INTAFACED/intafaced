import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeOtcPolicy } from './otc-policy.js';
import { otcDeskLawComposeWired } from './otc-compose-wiring.js';

export const OTC_TRACKER_ID = 'trade.otc' as const;
export const OTC_HONEST_GAPS = ['gap.socket_otc_maker_routing', 'gap.connect_venue_vault_custody'] as const;

const HERE = dirname(fileURLToPath(import.meta.url));
const OTC_MOUNTED_DOORS = ['policy', 'deskStatus', 'quote', 'accept', 'settle'] as const;
const OTC_DONE_BAR_TEST_FILES = [
  'otc-rfq-settle-donebar.test.ts',
  'otc-mount.reachable.test.ts',
  'otc-maker-routing-donebar.test.ts',
  'otc-mid-feed-donebar.test.ts',
  'otc-compose-wiring.test.ts',
] as const;

export function otcDeskLawComposeGapsClosed(): boolean {
  return otcDeskLawComposeWired();
}

function otcDoorsInRouterSource() {
  const src = readFileSync(join(HERE, '..', 'router.ts'), 'utf8');
  const start = src.search(/^\s{4}otc:\s*router\(\{/m);
  if (start === -1) return [];
  const next = src.slice(start + 1).search(/^\s{4}[a-zA-Z]+:\s*router\(\{/m);
  const block = next === -1 ? src.slice(start) : src.slice(start, start + 1 + next);
  return OTC_MOUNTED_DOORS.filter((door) => new RegExp(`\\b${door}\\s*:`).test(block));
}

export function otcTrackerBackendDoneBarMet(): boolean {
  if (otcDoorsInRouterSource().length !== OTC_MOUNTED_DOORS.length) return false;
  if (!OTC_DONE_BAR_TEST_FILES.every((file) => existsSync(join(HERE, file)))) return false;
  const p = describeOtcPolicy();
  return (
    p.inventsSpreadBps === false &&
    p.inventsStakeGate === false &&
    p.inventsMakerBook === false &&
    p.inventsMidPrice === false &&
    p.midFeedWiringHonest === true &&
    p.midFeedWiringStates.length === 4 &&
    p.bootMidFeedWiring.wiring === 'flag_off' &&
    p.moneyViaLedgerClientOnly === true
  );
}

export function otcMountVsTrackerBoardCard() {
  const mounted = otcDoorsInRouterSource();
  return {
    tracker: OTC_TRACKER_ID,
    doors: OTC_MOUNTED_DOORS.length,
    doorsMounted: mounted.length,
    gaps: OTC_HONEST_GAPS.length,
    backendDoneBarMet: otcTrackerBackendDoneBarMet(),
    mountComplete: mounted.length === OTC_MOUNTED_DOORS.length,
  };
}
