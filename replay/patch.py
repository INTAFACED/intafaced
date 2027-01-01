# Only for a replay: says more about what is found, and changes nothing that is played.
import sys


def swap(p, a, b):
    s = open(p).read()
    assert s.count(a) == 1, (p, s.count(a), a[:60])
    open(p, 'w').write(s.replace(a, b))


what = sys.argv[1]
if what == 'savings':
    swap('services/svc-savings/test/stories.test.ts', """good: (is) => is, seconds: 30 }).catch(() =>
      this.bad(who, [`$${terms.amount} was promised to somebody, and the wallet couldn't pay it: ${last}`]),
    );""", """good: (is) => is, seconds: 30 }).catch(async () => {
      const seen = await this.sees(who).catch(() => null);
      const open: string[] = [];
      for (const [n, t] of paid) if (!(await w.chain.used(who.wallet.address, n))) open.push(t.amount);
      const lost = await w.chain.read.getLogs({ event: { type: 'event', name: 'LoanLost', inputs: [{ name: 'amount', type: 'uint256', indexed: false }] }, fromBlock: 0n }).catch(() => []);
      const went = await judge.went({ who } as Told).catch(() => []);
      this.say(`BOOKS wallet ${await w.chain.has(who.wallet.address)} unpaid ${open.join('+')} seen ${JSON.stringify(seen)} losses ${JSON.stringify(lost.map((l) => [String(l.blockNumber), l.address, String((l as unknown as { args: { amount: bigint } }).args.amount)]))} went ${JSON.stringify(went.map((g) => [g.way, String(g.units), String(g.shares), String(g.block)]))}`);
      this.bad(who, [`$${terms.amount} was promised to somebody, and the wallet couldn't pay it: ${last}`]);
    });""")
elif what == 'ideas':
    swap('services/svc-trade/src/quant/live-run/random-runs.pg.test.ts',
         "      if (isListed) this.count('a permission stands after it was taken back');\n",
         """      if (isListed) this.count('a permission stands after it was taken back');
      if (isListed && told?.left?.permission !== true) {
        const again = (await this.callerOn(this.w.first).now({}).catch((e: unknown) => ({ runs: [], e: String(e) }))) as { runs: { runId: string }[] };
        const rows = await this.sql`SELECT run_id, state, created_at, started_at, stopped_at, sub_account, agent_address FROM trade.quant_live_runs WHERE user_id = ${this.w.userId} ORDER BY created_at`;
        const acts = await this.sql`SELECT business_key, kind, created_at, signature IS NOT NULL AS signed, last_outcome FROM trade.user_venue_actions WHERE user_id = ${this.w.userId} AND business_key LIKE ${'%' + one.run_id + '%'}`;
        this.say(`BOOKS told ${JSON.stringify(told ?? null)} of ${JSON.stringify(runs.map((x) => x.runId.slice(0, 4)))} AGAIN ${JSON.stringify(again.runs.find((x) => x.runId === one.run_id) ?? null)} up ${this.isUp} stale ${this.isStale} late ${this.late.length} now ${this.w.now().toISOString()} listed ${JSON.stringify(agents)} rows ${JSON.stringify(rows)} acts ${JSON.stringify(acts)}`);
      }
""")
elif what == 'refunds':
    swap('packages/money-judge/src/day.ts', "  const red = book.complaints.length > 0;\n", """  const red = book.complaints.length > 0;
  for (const d of book.deals.filter((x) => x.isBack && x.part === 'wallet-promises'))
    process.stdout.write(`REFUND ${d.units === 1n ? 'by a stranger' : 'by whoever was paid'}: ${book.everPaid(d) ? 'paid' : d.no !== null ? `refused ${d.no}` : d.yes ? (d.stopping ? 'agreed, then dropped' : `agreed, over: ${d.over ?? 'no'}`) : 'never heard'}\\n`);
""")
else:
    raise SystemExit(what)
