import re
p='services/svc-trade/src/wire-replay.test.ts'; s=open(p).read()
gone=['./admin/copy-bots-otc.js','./admin/insurance-topup.js','./support/trade-summary.js','./spot/promo-rest.js','./futures/internal-funding-rate.js','./futures/funding-history.js','./mm/seed-jobs.js','./mm/seed-health.js','./spot/buyback-door.js']
for g in gone: s,n=re.subn(r"import (?:type )?\{[^}]*\} from '"+re.escape(g)+r"';\n",'',s); assert n==1,g
def cut(pat,s,flags=re.S):
    s,n=re.subn(pat,'',s,count=1,flags=flags); assert n==1,pat; return s
s=cut(r"    seedPlaceEnabled: env\.TRADE_MM_SEED_ENABLED,\n",s)
s=cut(r"      otcLaw: otcDeskLaw,\n",s)
s=cut(r"      metricsWindowSeconds: parseMetricsWindowSeconds\([^\n]*\n",s)
s=cut(r"    new InsuranceTopupAdmin\([^\n]*\n",s)
s=cut(r"    new SupportTradeSummaryReader\([^\n]*\n",s)
s=cut(r"  registerPromoRest\([^\n]*\n",s)
s=cut(r"  const fundingHistory = memoryFundingHistory\(\);\n",s)
s=cut(r"  registerInternalFundingRate\(app, \{\n.*?\n  \}\);\n",s)
s=cut(r"  registerFundingHistory\(app, \{\n.*?\n  \}\);\n",s)
s=cut(r"  registerBuybackDoor\(app, \{\n.*?\n  \}\);\n",s)
s=cut(r"  const mmSeedTargets = [^\n]*\n",s)
s=cut(r"    mmSeed: presentMmSeedHealth\(\{\n.*?\n    \}\),\n",s)
a=s.index("  it('every request in the matrix"); b=s.index("  }, 600_000);\n",a)
s=s[:a]+"""  it('writes what every door answers now', async () => {
    const g = readGolden();
    const now = await replay(g.inputs);
    writeFileSync(process.env.CHECKER_OUT!, JSON.stringify(now));
    writeFileSync(process.env.CHECKER_OUT! + '.was', JSON.stringify(g));
"""+s[b:]
open(p,'w').write(s)
