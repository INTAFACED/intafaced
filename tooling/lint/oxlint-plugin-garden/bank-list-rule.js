const TEST_FILE = /(\.(test|spec|testkit)\.[cm]?[jt]sx?$)|(\.pw\.[cm]?[jt]s$)|(\/(test|tests|__tests__|e2e|testing|__fixtures__)\/)/u;
const APP = /\/apps\/customer\/src\//u;
const TABLE = /\/apps\/customer\/src\/app\/rooms\/money\.ts$/u;
const ROOM = /^\/bank\/([a-z0-9-]+)/u;
const BANK_LIST = 5;
const FIX =
  "make the list from the Bank's one table, apps/customer/src/app/rooms/money.ts (add a room there), or link to a room " +
  "with `bankPath('<key>')` from it";

const noBankList = {
  meta: { type: 'problem', docs: { description: "The Bank's rooms are listed once, in app/rooms/money.ts." } },
  create(context) {
    const file = String(context.filename ?? context.getFilename())
      .split('\\')
      .join('/');
    if (!APP.test(file) || TEST_FILE.test(file) || TABLE.test(file)) return {};
    const sites = [];
    const note = (node, text) => {
      const room = typeof text === 'string' ? ROOM.exec(text)?.[1] : undefined;
      if (room) sites.push({ node, room });
    };
    return {
      Literal: (node) => note(node, node.value),
      TemplateLiteral: (node) => note(node, node.quasis?.[0]?.value?.cooked),
      'Program:exit'() {
        const rooms = new Set(sites.map((s) => s.room));
        if (rooms.size < BANK_LIST) return;
        for (const { node, room } of sites)
          context.report({ node, message: `\`/bank/${room}\` is one of ${rooms.size} Bank rooms this file lists by hand: ${FIX}` });
      },
    };
  },
};

export const bankListRules = { 'no-bank-list': noBankList };
