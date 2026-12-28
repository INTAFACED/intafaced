import { readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { infoBody, streamMessage } from "./door.js";
import * as entry from "./index.js";
import { MarketReader } from "./index.js";

const PACKAGES = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const events = { onBook() {}, onTrades() {}, onPrices() {}, onAway() {} };

/** Every file and outside module the reader loads, followed through the packages' sources. */
function loadedFrom(start: string): { files: string[]; outside: string[] } {
  const files = new Set<string>();
  const outside = new Set<string>();
  const visit = (file: string) => {
    if (files.has(file)) return;
    files.add(file);
    for (const [, spec = ""] of readFileSync(file, "utf8").matchAll(
      /(?:\bfrom|\bimport|\bimport\s*\(|\brequire\s*\()\s*['"]([^'"]+)['"]/g,
    )) {
      const own = /^@intafaced\/([a-z0-9-]+)(?:\/(.+))?$/.exec(spec);
      if (spec.startsWith("."))
        visit(join(dirname(file), spec.replace(/\.js$/, ".ts")));
      else if (own) {
        const manifest = JSON.parse(
          readFileSync(join(PACKAGES, own[1]!, "package.json"), "utf8"),
        );
        const door =
          manifest.exports[own[2] === undefined ? "." : `./${own[2]}`] ??
          manifest.exports["./*"];
        const target: string = door.default.replace("*", own[2]);
        visit(
          join(
            PACKAGES,
            own[1]!,
            target.replace("./dist/", "src/").replace(/\.js$/, ".ts"),
          ),
        );
      } else outside.add(spec);
    }
  };
  visit(start);
  return {
    files: [...files].map((file) => relative(PACKAGES, file)).sort(),
    outside: [...outside].sort(),
  };
}

it("nothing the reader loads can sign: every import is followed to its end", () => {
  const { files, outside } = loadedFrom(
    join(PACKAGES, "market-reader/src/index.ts"),
  );
  expect(outside).toEqual(["node:zlib"]);
  expect(builtinModules).toContain("zlib");
  expect(files.filter((file) => !file.startsWith("market-reader/"))).toEqual([
    "ledger-client/src/money.ts",
    "venue-hyperliquid/src/l2-book.ts",
    "venue-hyperliquid/src/margin-tables.ts",
    "venue-hyperliquid/src/public-wire.ts",
    "venue-hyperliquid/src/wire-json.ts",
  ]);
  // The same walk does find the signer behind the package's main entry.
  const whole = loadedFrom(join(PACKAGES, "venue-hyperliquid/src/index.ts"));
  expect(whole.files).toContain("venue-hyperliquid/src/signing.ts");
});

it("the package gives out the reader and nothing that sends", () => {
  expect(Object.keys(entry).sort()).toEqual([
    "MarketReader",
    "MarketReaderError",
  ]);
});

it("asks only the closed list, and nothing a caller adds travels with it", () => {
  const extra = { user: "0xabc", nonce: 1, action: {} };
  expect(JSON.parse(infoBody({ type: "perpDexs", ...extra } as never))).toEqual(
    { type: "perpDexs" },
  );
  expect(
    JSON.parse(
      streamMessage("subscribe", {
        type: "trades",
        coin: "BTC",
        ...extra,
      } as never),
    ),
  ).toEqual({
    method: "subscribe",
    subscription: { type: "trades", coin: "BTC" },
  });
  expect(
    JSON.parse(
      streamMessage("subscribe", { type: "fastAssetCtxs", ...extra } as never),
    ),
  ).toEqual({
    method: "subscribe",
    subscription: { type: "fastAssetCtxs" },
  });
  expect(
    JSON.parse(
      infoBody({ type: "l2Book", coin: "BTC", figures: 3, ...extra } as never),
    ),
  ).toEqual({
    type: "l2Book",
    coin: "BTC",
    nSigFigs: 3,
  });
  for (const figures of [1, 5, "3", null])
    expect(() =>
      infoBody({ type: "l2Book", coin: "BTC", figures } as never),
    ).toThrow("2, 3 or 4");
  for (const type of ["clearinghouseState", "userFills", "order", "__proto__"])
    expect(() => infoBody({ type, ...extra } as never)).toThrow(
      "does not ask this",
    );
  for (const type of ["userEvents", "orderUpdates", "webData2"])
    expect(() =>
      streamMessage("subscribe", { type, ...extra } as never),
    ).toThrow("does not subscribe");
  expect(() =>
    streamMessage("post" as never, { type: "l2", coin: "BTC" }),
  ).toThrow("does not send");
});

it.each([
  "0x88806a71d74ad0a510b350545c9ae490912f0888",
  "0xabc",
  'BTC","user":"0x1',
  "",
  "a:b:c",
  "../exchange",
  7,
])("refuses %j as a coin, before anything is asked", async (coin) => {
  const asked: string[] = [];
  const reader = new MarketReader({
    events,
    fetch: async (url) => {
      asked.push(url);
      throw new Error("no network");
    },
  });
  expect(() => reader.watch(["BTC", coin as string])).toThrow(
    "not a market's name",
  );
  await expect(
    reader.candles({
      coin: coin as string,
      interval: "1m",
      startMs: 0,
      endMs: 1,
    }),
  ).rejects.toMatchObject({ code: "refused" });
  await expect(
    reader.fundingHistory({ coin: coin as string, startMs: 0 }),
  ).rejects.toMatchObject({ code: "refused" });
  await expect(
    reader.wideBook({ coin: coin as string, figures: 3 }),
  ).rejects.toMatchObject({ code: "refused" });
  await expect(
    reader.candles({ coin: "BTC", interval: "7m", startMs: 0, endMs: 1 }),
  ).rejects.toMatchObject({ code: "refused" });
  expect(asked).toEqual([]);
  expect(reader.status().coins).toBe(0);
});

it("every read goes to one address, and follows no redirect", async () => {
  const asked: unknown[] = [];
  const reader = new MarketReader({
    events,
    fetch: async (url, init) => {
      asked.push([url, init.redirect]);
      return { ok: true, status: 200, text: async () => "[]" };
    },
  });
  await reader.candles({ coin: "BTC", interval: "1m", startMs: 0, endMs: 1 });
  expect(asked).toEqual([["https://api.hyperliquid.xyz/info", "error"]]);
});
