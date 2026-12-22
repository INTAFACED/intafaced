p = 'services/svc-trade/src/wire-replay.test.ts'
s = open(p).read()
a = s.index("  it('every request in the matrix")
b = s.index("  }, 600_000);\n", a)
s = (
    s[:a]
    + """  it('writes what every door answers now', async () => {
    const g = readGolden();
    const now = await replay(g.inputs);
    writeFileSync(process.env.CHECKER_OUT!, JSON.stringify(now));
    writeFileSync(process.env.CHECKER_OUT! + '.was', JSON.stringify(g));
"""
    + s[b:]
)
open(p, 'w').write(s)
