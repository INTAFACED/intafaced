import os,subprocess,sys
R=os.getcwd()+'/services/svc-personal-pay/'
P='src/promises.ts';W='src/watch.ts';N='src/network.ts';V='src/views.ts';L='src/leave.ts';Y='src/payments.ts';K='src/links.ts';S='src/server.ts';U='src/purse.ts';M='drizzle/20261231160000_personal_pay_needs_a_yes.sql'
F='src/freeze.ts'
X=[('control',F,'','','freeze'),('control',F,'','','freeze'),
('back with both signatures',K,'collect_to = NULL, collect_signature = NULL','collect_to = collect_to','freeze'),
('nobody asks before it goes',W,'if (!(await may())) return;\n      if (!(await write','if (!(await write','freeze'),
('only asked at the end',W,'if (!(await may())) return;\n    try','try','freeze'),
('no answer counts as not frozen',F,'return UNASKED;','return null;','freeze'),
('signing doesn’t ask',Y,"  await awake(app, who.id);\n  await app.promises",'  await app.promises','freeze'),
('a stop waits for the answer',W,'stops !== null || mayLeave(','mayLeave(','freeze'),
('a link hands on its money',W,'l.collect_signature), true)','l.collect_signature), false)','freeze'),
('a link fills itself',W,'l.signature), true)','l.signature), false)','freeze'),
('says nothing was sent though it went',V,'problem === FROZEN && sent_tx === null','problem === FROZEN','freeze'),
('a paused link is collected',K,'await linkAwake(app, row.owner);','','freeze'),
('what is held back can’t be taken back',K,' && !stayed(row)','','freeze'),
('what is planned doesn’t say it',V,'frozen && state ===','(false as boolean) && state ===','freeze'),
('what is put in before the claim counts as handed in',K,'sent_at = NULL, sent_tx = NULL','sent_at = NULL','freeze'),
('a link can’t be signed for asks nobody',K,"    await awake(app, who.id);\n    await app.promises",'    await app.promises','freeze'),
]
n=int(os.environ['MACHINE']); bad=0
for i,(name,f,old,new,t) in enumerate(X):
  if name!='control' and i%6!=n: continue
  if name=='control' and i!=n%2: continue
  s=open(R+f).read()
  if name!='control' and s.count(old)!=1: print('NOT FOUND',s.count(old),name,flush=True); bad+=1; continue
  try:
    if name!='control': open(R+f,'w').write(s.replace(old,new))
    q=subprocess.run(['npx','vitest','run',f'test/{t}.test.ts'],cwd=R,capture_output=True,text=True,timeout=600); o=q.stdout+q.stderr
  finally: open(R+f,'w').write(s)
  red=q.returncode!=0 and ' failed' in o; l=[x.strip()[:170] for x in o.splitlines() if x.strip().startswith('×')]
  print('caught' if red else 'PASSES',name,'|',l[0] if l else '',flush=True)
  if red==(name=='control'): bad+=1; print(o[-4000:],flush=True)
print('WRONG:',bad); sys.exit(1 if bad else 0)
