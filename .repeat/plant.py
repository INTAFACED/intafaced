p='test/two-payments.test.ts'
s=open(p).read()
at="    const second = keepsAsking(kim, '590', c);\n"
assert s.count(at)==1
# A block that comes after the last round, as the practice pools make them by themselves.
open(p,'w').write(s.replace(at,"    await w.chain.mine(1);\n"+at))
