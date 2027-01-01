import re,sys
p,rule=sys.argv[1:3]
s=open(p).read()
old=r"if \(missed\.some\(\(d\) => !this\.excused\.has\(d\)\) && \(await this\.read\(b\)\) === null && !isEnd\)\s*continue;"
assert len(re.findall(old,s))==1
ask="missed.some((d) => !this.excused.has(d))"
half="(isEnd || Math.random() < 0.5)"
new={"new":f"if ({ask} && ({half} ? await this.read(b) : null) === null && !isEnd) continue;","old":f"if ({ask} && {half}) await this.read(b);"}[rule]
open(p,"w").write(re.sub(old,lambda m:new,s))
