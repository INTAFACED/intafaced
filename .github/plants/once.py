"""The freeze tests of people pay as they are, several times, and with one small change each that they have to notice."""
import os, subprocess, sys
S='services/svc-personal-pay/'; V,W=S+'src/views.ts',S+'src/watch.ts'
M=int(os.environ['MACHINE'])
KEPT="  !frozen ? why : row.sent_tx === null ? 'frozen' : 'left_before_freeze';"
P=[None,None,None,
 ('nothing troubles it, so no freeze is told of',[(V,KEPT,"  frozen && (why === 'money' || why === 'service') ? (row.sent_tx === null ? 'frozen' : 'left_before_freeze') : why;")]),
 ('the last question comes before it is written down',[(W,"      if (!(await write(tx))) return;\n      this.stopAt('written');\n","      if (!(await goes())) return void (await may());\n      if (!(await write(tx))) return;\n      this.stopAt('written');\n"),(W,"      if (!(await goes())) {\n        await unwrite(tx);","      if (false as boolean) {\n        await unwrite(tx);")]),
 ('what was written down stays',[(W,"        await unwrite(tx);\n","")]),
 ('a frozen one is not asked about',[(V,"(['planned', 'sending', 'leaving'].includes(one.state) || one.waitsFor !== null)","(one.state === 'planned' || one.waitsFor !== null)")]),
 ('a stop in between is overtaken',[(W,"is never sent.\n      if (!(await write(tx))) return;\n","is never sent.\n")]),
 ('the last answer is not heard',[(W,"      if (!(await goes())) {","      if (!(await goes()) && (false as boolean)) {")]),
]
def play():
    r=subprocess.run('npx vitest run test/freeze.test.ts',shell=True,cwd=S,capture_output=True,text=True,env={**os.environ,'NO_COLOR':'1'})
    return r.returncode,r.stdout+r.stderr
if P[M] is None:
    if M==2: r=subprocess.run('pnpm run typecheck',shell=True,cwd=S,capture_output=True,text=True); print('TYPES','green' if r.returncode==0 else 'RED',(r.stdout+r.stderr)[-3000:])
    for n in range(2):
        code,text=play(); print('AS IT IS','green' if code==0 else 'RED',[l.strip() for l in text.splitlines() if 'Tests ' in l],flush=True)
        if code: print(text[-9000:]); sys.exit(1)
    sys.exit(0)
name,eds=P[M]
for f,a,b in eds:
    s=open(f).read(); assert s.count(a)==1,(name,a,s.count(a)); open(f,'w').write(s.replace(a,b))
code,text=play(); fell=sorted({l.strip()[:200] for l in text.splitlines() if l.strip().startswith('FAIL')})
print('noticed' if code and fell else 'NOT NOTICED','|',name,'|',fell[:5]); print(text[-2500:])
sys.exit(0 if code and fell else 1)
