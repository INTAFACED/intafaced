import { INDEXER_EXPLORER_ADDRESS_TXS, type ExplorerAddressTxsPage } from '@intafaced/contracts/indexer-procedures';
import { expect, it } from 'vitest';
import { createApiClient } from '../../../shared/api';
import { createExplorerApi, isBehind } from './explorer-api';

const WALLET = `0x${'a'.repeat(40)}`;
const hashOf = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;
const row = (height: number): ExplorerAddressTxsPage['rows'][number] => ({
  chainId: 1,
  hash: hashOf(height),
  blockHeight: height,
  blockHash: hashOf(height),
  index: 0,
  timestamp: height * 10,
  from: null,
  to: null,
  status: 'success',
  revertReason: null,
  transfers: [],
  native: [],
});

/** TEST service with two rows a page. An older one doesn't know `pages`. */
function serves(heights: readonly number[], knows: boolean) {
  const asked: unknown[] = [];
  const fetch = async (url: RequestInfo | URL) => {
    const input = JSON.parse(new URL(String(url), 'http://test').searchParams.get('input')!) as Record<string, never>;
    const { cursor, pages } = INDEXER_EXPLORER_ADDRESS_TXS.input.parse(input);
    asked.push([cursor?.height ?? null, pages]);
    const left = heights.filter((height) => !cursor || height < cursor.height);
    const rows = left.slice(0, 2 * (knows ? (pages ?? 1) : 1)).map(row);
    const last = rows.at(-1);
    const data: ExplorerAddressTxsPage = {
      rows,
      nextCursor: left.length > rows.length && last ? { height: last.blockHeight, index: 0, hash: last.hash } : null,
      ...(knows && pages ? { pages } : {}),
      traced: true,
      asOf: '2026-12-27T00:00:00.000Z',
      asOfHeight: 100,
    };
    return Response.json({ result: { data } });
  };
  return { asked, explorer: createExplorerApi(createApiClient({ fetch })) };
}

// Catches: everything after a wallet's newest page gone from Money and Activity while the app is newer than the service, and the
// list called complete. Every answer by itself is right.
it.each([
  ['a service that gives them at once', true, [[null, 3]]],
  [
    'a service from before that',
    false,
    [
      [null, 3],
      [7, 2],
      [5, 1],
    ],
  ],
] as const)('lists the newest pages of a wallet whole: %s', async (_which, knows, questions) => {
  for (const [heights, whole] of [
    [[8, 7, 6, 5, 4], true],
    [[8, 7, 6, 5, 4, 3, 2, 1], false],
  ] as const) {
    const { asked, explorer } = serves(heights, knows);
    const now = await explorer.addressTxsUpTo(3, 1, WALLET);
    if (!now.ok) throw new Error(now.message);
    expect(now.data.rows.map((one) => one.blockHeight)).toEqual(heights.slice(0, 6));
    // what isn't listed yet is said
    expect(now.data.nextCursor?.height ?? null).toBe(whole ? null : 3);
    expect(asked).toEqual(questions);
  }
});

// Catches: "No transfers yet" to somebody who had just paid five people, from a service that had read 75,849 blocks of 118,137 (the beta, 2 Jan 2027).
it.each([
  ['clearly behind the network', 75_849, 118_137, true],
  ['nothing read so far', null, 118_137, true],
  ['the network not seen yet', 75_849, null, true],
  ['the newest block', 118_137, 118_137, false],
  ['some blocks between two looks', 118_130, 118_137, false],
  ['a service that doesn’t say it', 75_849, undefined, false],
])('knows whether a list still misses newer transfers: %s', (_which, asOfHeight, networkHeight, behind) => {
  expect(isBehind({ asOfHeight, networkHeight })).toBe(behind);
});
