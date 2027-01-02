// @vitest-environment happy-dom
/**
 * A page that stood open while the app was updated asks for a file our server may no longer have. On 1 January somebody couldn't close a trade for that
 * reason: what signs came only with the first press. So this follows every import from the presses that close, turn, cancel and protect. Each file that still
 * comes later is either loaded ahead (`base/way-out.ts`), or stands below with the reason why nobody needs it to get out.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { bringWayOut } from './base/way-out';

const SRC = resolve(import.meta.dirname, '..');
const fileAt = (at: string): string | undefined =>
  [at, `${at}.ts`, `${at}.tsx`, `${at}/index.ts`, `${at}/index.tsx`].find((one) => existsSync(one) && statSync(one).isFile());
const bare = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');

/** What a file imports at once, and what it asks for later. Types are no files. */
function importsOf(file: string): { now: string[]; later: string[] } {
  const text = bare(readFileSync(file, 'utf8')),
    now: string[] = [],
    late: string[] = [];
  for (const [, names = '', from] of text.matchAll(/^\s*(?:import|export)\s+(?!type\b)([^'";]*?\bfrom\s*)?['"]([^'"]+)['"]/gm)) {
    const listed = /^\{([^}]*)\}\s*from\s*$/
      .exec(names)?.[1]
      ?.split(',')
      .map((one) => one.trim());
    if (!listed?.filter(Boolean).every((one) => one.startsWith('type '))) now.push(from!);
  }
  for (const [, type, from, member] of text.matchAll(/(typeof\s+)?\bimport\(\s*['"]([^'"]+)['"]\s*\)(\.[A-Z])?/g))
    if (!type && !member) late.push(from!);
  return { now, later: late };
}
const named = (from: string, file: string): string => {
  const at = from.startsWith('.') ? fileAt(resolve(dirname(file), from)) : undefined;
  return at ? relative(SRC, at) : from;
};
/** Every file that comes later, from these on, with the one that asks for it. */
function latesFrom(roots: readonly string[]): Map<string, string> {
  const seen = new Set<string>(),
    lates = new Map<string, string>(),
    queue = [...roots];
  for (const one of queue) {
    if (seen.has(one) || !/\.tsx?$/.test(one) || !existsSync(join(SRC, one))) continue;
    seen.add(one);
    const { now, later } = importsOf(join(SRC, one));
    queue.push(...now.map((from) => named(from, join(SRC, one))));
    for (const from of later) lates.set(named(from, join(SRC, one)), one);
  }
  return lates;
}

/** Where the presses are: the engine, what signs, and what each size draws for them. */
const PRESSES = [
  'next/live/orders/engine.ts',
  'next/live/access.ts',
  'next/live/wallet.ts',
  'next/ui/desk/index.tsx',
  'next/ui/glass/stage.tsx',
  'next/ui/phone/sheet.tsx',
];
const LIVE = 'next/live/way-out.ts',
  DESK = 'next/ui/desk/index.tsx',
  GLASS = 'next/ui/glass/index.tsx',
  PHONE = 'next/ui/phone/index.tsx';
/** Loaded ahead: the list it stands in, and its name there. */
const AHEAD: Readonly<Record<string, readonly [list: string, name: string][]>> = {
  'viem/accounts': [[LIVE, 'signerHere']],
  'features/protocol/embedded-wallet/owner-signer.ts': [[LIVE, 'walletSignerHere']],
  'features/protocol/embedded-wallet/test-provider-client.ts': [[LIVE, 'walletSignerHere']],
  'features/protocol/embedded-wallet/provider-client-viem.ts': [[LIVE, 'walletSignerHere']],
  'features/protocol/embedded-wallet/wallet-door.ts': [[LIVE, 'walletSignerHere']],
  'features/protocol/embedded-wallet/own-close.ts': [[LIVE, 'own-close']],
  'next/live/orders/rarer.ts': [[LIVE, 'bringRarer']],
  'next/live/orders/at-once.ts': [[LIVE, './orders/at-once']],
  'next/live/orders/spread-send.ts': [[LIVE, './orders/spread-send']],
  'next/ui/desk/Review.tsx': [
    [DESK, 'ReviewModal.prefetch'],
    [DESK, 'PastReceiptModal.prefetch'],
    [DESK, 'EditModal.prefetch'],
    [DESK, 'EditMarginModal.prefetch'],
  ],
  'next/ui/desk/Leave.tsx': [[DESK, 'LeaveModal.prefetch']],
  'next/ui/desk/PriceFrom.tsx': [[DESK, 'PriceFromModal.prefetch']],
  'next/ui/desk/Commands.tsx': [[DESK, 'CommandsModal.prefetch']],
  'next/ui/desk/one-click-go.tsx': [
    [DESK, 'OneClickModal.prefetch'],
    [DESK, 'OneClickHere.prefetch'],
  ],
  'next/ui/desk/chart/Menus.tsx': [[DESK, 'ChartMenus.prefetch']],
  'next/ui/desk/parts/KeepReview.tsx': [[DESK, 'keepsHere']],
  'next/ui/desk/parts/TargetRows.tsx': [[DESK, 'TARGETS']],
  'next/ui/desk/waits/row.tsx': [[DESK, 'waitsHere']],
  'next/ui/desk/parts/Snapshot.tsx': [[DESK, 'savedHere']],
  'next/ui/desk/parts/AccountBox.tsx': [[DESK, 'AccountModal.prefetch']],
  'next/ui/desk/boxes/DeskLists.tsx': [[DESK, 'Held.prefetch']],
  'next/ui/desk/boxes/hand-moves.ts': [[DESK, 'bringsHand']],
  'next/base/OverTime.tsx': [
    [DESK, 'timedHere'],
    [PHONE, 'timedHere'],
  ],
  'next/ui/columns/ended-idea.tsx': [
    [GLASS, 'EndedIdeas.prefetch'],
    [PHONE, 'EndedIdeas.prefetch'],
  ],
  'next/ui/columns/to-entry.tsx': [
    [GLASS, 'ToEntry.prefetch'],
    [PHONE, 'ToEntry.prefetch'],
  ],
  'next/ui/desk/after/LastTrade.tsx': [[DESK, 'closedHere']],
  'next/ui/desk/SentLine.tsx': [[DESK, 'SentAtFoot.prefetch']],
  'next/ui/phone/sheet-more.tsx': [[PHONE, 'moreSheetsHere']],
  'next/ui/phone/pro.tsx': [[PHONE, 'ProForm.prefetch']],
  'next/ui/phone/study.tsx': [[PHONE, 'Study.prefetch']],
};
/** The pages of their own that hold the presses: they are loaded ahead too. */
const WHOLE: readonly (readonly [string, string])[] = [
  [GLASS, 'Stage.prefetch'],
  [PHONE, 'Sheets.prefetch'],
  [PHONE, 'SentLater.prefetch'],
];
/** Nobody needs these to get out. Whoever adds one here says why. */
const NOT_NEEDED: Readonly<Record<string, readonly string[]>> = {
  'shows or explains, and no press on it sends anything': [
    'next/ui/desk/Workspace.tsx',
    'next/ui/desk/Morning.tsx',
    'next/ui/desk/parts/Shared.tsx',
    'next/ui/desk/parts/RealTrades.tsx',
    'next/ui/desk/parts/LookOnly.tsx',
    'next/ui/desk/parts/Glance.tsx',
    'next/ui/desk/parts/PriceCurve.tsx',
    'next/ui/desk/parts/ActivityNotice.tsx',
    'next/ui/desk/parts/PeekCard.tsx',
    'next/ui/desk/parts/PriceCard.tsx',
    'next/ui/desk/boxes/AddPanel.tsx',
    'next/ui/you/bits.tsx',
    'next/ui/desk/parts/IfItMoves.tsx',
    'next/base/trade-risk.ts',
    'next/ui/desk/parts/PortfolioRisk.tsx',
    'next/ui/desk/parts/FlowTools.tsx',
    'next/ui/desk/parts/ContextPanels.tsx',
    'next/ui/desk/parts/History.tsx',
    'next/ui/columns/morning-is.tsx',
    'next/ui/columns/dates.tsx',
    'next/ui/first/book.tsx',
    'next/ui/first/risk.tsx',
    'next/ui/desk/FirstTrade.tsx',
    'next/manual/index.ts',
    'next/speech/speaks.tsx',
    'next/ui/glass/stage-told.ts',
    'next/ui/desk/after/Away.tsx',
    'next/ui/desk/past/Past.tsx',
    'next/ui/phone/past/room.tsx',
  ],
  'how the page is set up': [
    'next/base/renewing.ts',
    'next/ui/desk/Settings.tsx',
    'next/ui/desk/slippage.tsx',
    // Written before a trade. The review of a close never asks for it.
    'next/ui/desk/checklist.tsx',
    'next/ui/columns/checklist-edit.tsx',
    'next/ui/desk/parts/Lists.tsx',
    'next/ui/desk/chart/Sets.tsx',
    'next/ui/desk/chart/OwnLine.tsx',
    'next/ui/desk/chart/counts.ts',
    'next/ui/desk/chart/own-studies.ts',
    'next/ui/desk/chart/Drawn.tsx',
    'next/ui/desk/chart/Band.tsx',
    'next/ui/desk/chart/Traded.tsx',
    'next/ui/desk/chart/shapes.ts',
    'next/ui/desk/boxes/WindowKeys.tsx',
    'next/ui/desk/boxes/BoxMenuInside.tsx',
    'next/ui/desk/boxes/between-tabs.ts',
  ],
  'a recorded market, where no order is real': [
    'next/ui/desk/chart/Replay.tsx',
    'next/ui/desk/parts/RecordedTrade.tsx',
    'next/ui/desk/recorded/Hour.tsx',
    'next/ui/replay/asked.tsx',
    'next/ui/phone/ten/hour.tsx',
    'next/ui/phone/ten/room.tsx',
  ],
  'an alert, a scan or a note beside the trade': [
    'next/ui/desk/chart/AskAlert.tsx',
    'next/ui/desk/parts/AlertsBox.tsx',
    'next/ui/desk/parts/Scanner.tsx',
    'next/ui/alerts/Condition.tsx',
    'next/ui/alerts/TellHere.tsx',
    '@intafaced/conditions',
    'next/ui/desk/after/NotePanel.tsx',
    'next/ui/desk/after/PicturePanel.tsx',
  ],
  'works by itself behind the page, and the page goes on without it': [
    'next/ui/desk/last-picture.ts',
    'next/ui/desk/practise.ts',
    'next/desk-way.ts',
    'next/base/felt.ts',
    'next/base/command/voice.ts',
  ],
  'the same lists come through our service without it': ['features/trade/venue/wallet-reads.ts'],
  'money that leaves or moves, never an order that closes': [
    'features/protocol/embedded-wallet/owner-transaction.ts',
    'features/protocol/embedded-wallet/owner-ways.ts',
    'features/protocol/embedded-wallet/own-withdrawal.ts',
    'shared/device-signing-key.ts',
    '@intafaced/venue-hyperliquid/signing',
    'next/ui/desk/after/PayLine.tsx',
    'next/ui/rooms/payday/win-row.tsx',
  ],
  'a slower way to open or close, beside Close itself': ['next/base/SpreadOrder.tsx'],
};

const listIn = (file: string): string =>
  /const (?:WAY_OUT|PARTS) = \[([\s\S]*?)\n?\];/.exec(readFileSync(join(SRC, file), 'utf8'))?.[1] ?? '';

// Catches: a press to close, halve, cancel or move a stop that first asks for a file, which a page from before an update can no longer get.
test('nothing between a press that closes or protects and its receipt asks for a file that wasn’t loaded ahead (money)', () => {
  const spared = Object.values(NOT_NEEDED).flat(),
    lates = latesFrom([...PRESSES, ...Object.keys(AHEAD)]);
  const unsaid = [...lates].filter(([file]) => !AHEAD[file] && !spared.includes(file)).map(([file, by]) => `${file}, asked for by ${by}`);
  expect(unsaid, 'load it ahead (base/way-out.ts), or say in NOT_NEEDED why nobody needs it to get out').toEqual([]);
  expect(
    [...Object.keys(AHEAD), ...spared].filter((file) => !lates.has(file)),
    'nothing asks for these any more',
  ).toEqual([]);
  for (const [list, name] of [...Object.values(AHEAD).flat(), ...WHOLE]) expect(listIn(list), `${name} in ${list}`).toContain(name);
});

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

// Catches: one file that didn't come while the line was gone, which nobody asks for again until the press that needs it.
test('a part that didn’t come is asked for again until it is here, and the others only once (money)', async () => {
  let fails = 2;
  const lost = vi.fn(async () => {
      if (fails-- > 0) throw new TypeError('TEST: error loading dynamically imported module');
    }),
    here = vi.fn(async () => undefined);
  const stop = bringWayOut([lost, here]);
  await vi.advanceTimersByTimeAsync(30_000);
  expect([lost.mock.calls.length, here.mock.calls.length]).toEqual([3, 1]);
  await vi.advanceTimersByTimeAsync(300_000);
  expect(lost).toHaveBeenCalledTimes(3);
  stop();
});
