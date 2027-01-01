// Puts one mistake on purpose into this throwaway copy, to see whether the tests find it.
import { readFileSync, writeFileSync } from 'node:fs';
const SRC = 'services/svc-trade/';
const RULE = 'src/venue/stop-in-a-freeze.ts';
const COND = 'src/venue/spot-conditionals.ts';
const PLANTS = {
  day: [[RULE, 'const SET_BEFORE_MS = 24 *', 'const SET_BEFORE_MS = 22 *']],
  edge: [[RULE, '> SET_BEFORE_MS', '>= SET_BEFORE_MS']],
  moved: [[RULE, 'row.termsAt.getTime()', 'row.createdAt.getTime()']],
  ours: [['src/self-freeze-events.ts', "by === 'owner' ? new Date(since) : null", 'new Date(since)']],
  account: [[RULE, '  account.owner.toLowerCase() === row.owner.toLowerCase() &&\n  account.subAccount === null &&\n', '']],
  size: [[RULE, '  intent.amount <= (row.exitQuantity ?? row.quantity) &&\n', '']],
  price: [[RULE, "intent.type === 'limit' && intent.price === row.limitPrice", 'true']],
  key: [[COND, 'if (since !== null && !(stop && staysInFreeze(stop, since)))', 'if (since !== null && !stop)']],
  door: [[COND, 'return !!row && !!since && isItsSale(row, action) && staysInFreeze(row, since);', 'return true;']],
  unsaid: [
    [
      COND,
      'const since = await this.deps.freeze.since(row.userId);',
      'const since = await this.deps.freeze.since(row.userId).catch(() => null);',
    ],
    [COND, 'this.deps.freeze?.since(stop.userId)]);', 'this.deps.freeze?.since(stop.userId).catch(() => this.deps.now())]);'],
  ],
  moment: [
    [
      'src/quant/live-run/ports.ts',
      "if (frozen && since === null) throw new AccountFreezeUnavailable('identity named no moment for the freeze');",
      '',
    ],
  ],
  page: [['src/venue/freeze-left.ts', 'setAt !== null && now.getTime() - setAt.getTime() > SET_BEFORE_MS', 'setAt !== null']],
  database: [
    [
      'drizzle/20270101090000_stop_terms_since.sql',
      'NEW.terms_at := NEW.updated_at;',
      'NEW.terms_at := COALESCE(OLD.terms_at, OLD.updated_at);',
    ],
  ],
  twice: [
    [RULE, "row.side === 'buy' && row.kind === 'bracket'", "row.side === 'buy'"],
    [RULE, "row.side === 'sell' && (", "(row.side === 'sell' || row.kind === 'stop_market') && ("],
  ],
};
for (const [file, from, to] of PLANTS[process.argv[2]]) {
  const text = readFileSync(SRC + file, 'utf8');
  if (text.split(from).length !== 2) throw new Error(`${file}: not there once: ${from}`);
  writeFileSync(SRC + file, text.replace(from, to));
}
