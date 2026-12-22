# The mistakes the staying tests miss, planted in the code BEFORE the cut: do the tests that leave or change notice them?
import sys, subprocess, json, os, time

P = 'services/svc-trade/src/'
PL = {
    'T02': ('spot/trade-service/order-place.ts', "if (tif === 'PO' && orderType !== 'limit') {", "if (Date.now() < 0) {", 2),
    'T05': ('spot/trade-service/order-place.ts', '  await assertEmailProved(svc.emailProof, userId);\n', '', 1),
    'T06': ('spot/trade-service/order-place.ts', 'await assertSubAccountOwned(svc.subAccounts, userId, input.subAccountId);', 'void assertSubAccountOwned;', 2),
    'T07': ('spot/trade-service/order-place.ts', "input.subAccountId == null && kind !== 'copy.mirror' && !isPlacedForThem(input.clientOrderId);", 'input.subAccountId == null && !isPlacedForThem(input.clientOrderId);', 1),
    'T09': ('spot/trade-service/fills.ts', '{ maker: maker.feeTier, taker: taker.feeTier },', '{ maker: taker.feeTier, taker: taker.feeTier },', 1),
    'T10': ('spot/trade-service/fills.ts', "const quoteAmount = mul(price, qty, 'floor');\n  if (quoteAmount <= 0n) {", "const quoteAmount = mul(price, qty, 'ceil');\n  if (quoteAmount <= 0n) {", 1),
    'T14': ('spot/trade-service/holds.ts', '    stored.accountId !== expectedAccount ||\n', '', 1),
    'T16': ('spot/trade-service/holds.ts', 'if (outcome.order.filledQty > 0n && !isBuyback', 'if (outcome.order.filledQty >= 0n && !isBuyback', 1),
    'T18': ('spot/trade-service/order-change.ts', 'if (!order || order.userId !== principal.userId) {', 'if (!order) {', 1),
    'T21': ('spot/trade-service/events.ts', 'eventAccountId: input.makerAccountId,', 'eventAccountId: input.takerAccountId,', 1),
    'T22': ('admin/customer-orders.ts', "    requireScope(principal, COPY_LOOKUP_SCOPE);\n", '', 1),
    'T23': ('admin/agreements.ts', '    readonly approvalId: string;\n      readonly clientRequestId: string;\n    },\n  ): Promise<EligibilityRulesView> {\n    requireOperatorWrite(principal);', '    readonly approvalId: string;\n      readonly clientRequestId: string;\n    },\n  ): Promise<EligibilityRulesView> {\n    requireOperator(principal);', 1),
    'T27': ('futures/futures-jobs.ts', 'policy: { maxAgeMs: 0 } });', 'policy: { maxAgeMs: 1 } });', 1),
    'T32': ('futures/matched-orders.ts', 'if (this.deps.assertDerivativesAccess && input.reduceOnly !== true) {', 'if (Date.now() < 0 && this.deps.assertDerivativesAccess && input.reduceOnly !== true) {', 1),
    'T36': ('index.ts', '  assertDerivativesAccess: derivativesGate,\n', '', 1),
}
if __name__ == '__main__':
    files = open('checker/old_tests.txt').read().split()
    rep = os.path.abspath('checker-report.json')

    def run():
        if os.path.exists(rep): os.remove(rep)
        o = subprocess.run(f"pnpm exec vitest run {' '.join(files)} --reporter=json --outputFile={rep}", shell=True, cwd='services/svc-trade', capture_output=True, text=True)
        try: r = json.load(open(rep))
        except Exception: return {'NO REPORT ' + (o.stdout + o.stderr)[-500:]}, 0
        short = lambda n: n.split('/svc-trade/')[-1]
        bad = {short(x['name']) + ' > ' + k['fullName'] for x in r['testResults'] for k in x['assertionResults'] if k['status'] == 'failed'}
        bad |= {short(x['name']) + ' (file)' for x in r['testResults'] if x['status'] == 'failed' and not any(k['status'] == 'failed' for k in x['assertionResults'])}
        return bad, r['numTotalTests']

    base, n = run()
    print('BASE', n, 'tests', sorted(base), flush=True)
    for i in sys.argv[1].split(','):
        f, a, b, c = PL[i]; s = open(P + f).read()
        if s.count(a) != c: print(f'OLD {i} | DOES NOT FIT ({s.count(a)})', flush=True); continue
        t = time.time(); open(P + f, 'w').write(s.replace(a, b)); got, n = run(); open(P + f, 'w').write(s); new = got - base
        print(f"OLD {i} | {len(new)} old tests notice | {round(time.time()-t)}s {n} tests", flush=True)
        for x in sorted(new)[:14]: print(f'OLD {i} |    ', x[:300], flush=True)
