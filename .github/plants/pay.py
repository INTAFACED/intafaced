import os,subprocess,sys
R=os.getcwd()+'/services/svc-personal-pay/'
P='src/promises.ts';W='src/watch.ts';N='src/network.ts';V='src/views.ts';L='src/leave.ts';Y='src/payments.ts';K='src/links.ts';S='src/server.ts';U='src/purse.ts';M='drizzle/20261231160000_personal_pay_needs_a_yes.sql'
F='src/freeze.ts'
X=[('control',P,'','','beside'),('control',P,'','','two-nodes'),
('no answer counts as a yes',P,'if (err instanceof MoneyUnanswered) return null;','if (err instanceof MoneyUnanswered) return { ok: true as const, promises: [] };','beside'),
('a no leaves the signature',P,'asked_signature = NULL, signed_at = NULL, take_no = NULL','signed_at = signed_at','beside'),
('nobody asks again',P,'      await this.askAgain();\n','','beside'),
('nothing says that it is handed over',P,'      await tx`INSERT INTO handed_over DEFAULT VALUES ON CONFLICT DO NOTHING`;\n','','handed-over'),
('whoever is writing isn’t waited for',M,"  PERFORM pg_advisory_xact_lock_shared(hashtextextended('personal-pay:handed-over', 0));\n",'','handed-over'),
('nobody looks whether it still answers',P,"      await door.carry({ rows: [], last: false });\n      return;",'      return;','beside'),
('held is only what was signed here',V,'purse.promised ?? held','held','beside'),
('the day isn’t handed on',V,'day: purse.day }','day: null }','beside'),
('a height is enough for what is final',N,'block <= finalBlock && (await this.blocks.under({ number: block, hash: blockHash }, { number: finalBlock, hash: finalHash }))','block <= finalBlock && finalHash !== blockHash','two-nodes'),
('the newest block is enough for what is over',W,'if (await this.app.network.wasUnused(number, head)) return true;','if ((await this.app.network.wasUnused(number, head)) || before > 0n) return true;','two-nodes'),
('what waits for a yes is dropped',L,'NOT is_signed AND seen','signature IS NULL AND seen','beside'),
('a stop waits for the yes',W,'(signature IS NOT NULL OR stop_signature IS NOT NULL)','signature IS NOT NULL','beside'),
('what is taken back waits for the yes',W,'(signature IS NOT NULL OR back_signature IS NOT NULL)','signature IS NOT NULL','beside'),
('asked before the name is looked at',Y,'if (change !== null && change.sawChange !== row.saw_change) throw nameChanged(change, row.to_now);\n    }\n    const { time }','if (change !== null && change.sawChange !== row.saw_change) await promises?.take(0n).catch(() => undefined);\n    }\n    const { time }','beside'),
('the old copy still says that it is ready',S,'app.promises === null && handedOver !== undefined','(false as boolean) && handedOver !== undefined','handed-over'),
('waits as something that nobody signed',V,'if (!p.is_signed && p.seen === null) return','if (p.signature === null && p.seen === null) return','beside'),
('back with both signatures',K,'collect_to = NULL, collect_signature = NULL','collect_to = collect_to','freeze'),
('nobody asks before it goes',W,'if (!(await may())) return;\n      if (!(await write','if (!(await write','freeze'),
('only asked at the end',W,'if (!(await may())) return;\n    try','try','freeze'),
('no answer counts as not frozen',F,'return UNASKED;','return null;','freeze'),
('signing doesn’t ask',Y,"  await awake(app, who.id);\n  return withMoney",'  return withMoney','freeze'),
('a stop waits for the answer',W,'stops !== null || mayLeave(','mayLeave(','freeze'),
('a link hands on its money',W,'l.collect_signature), true)','l.collect_signature), false)','freeze'),
('a link fills itself',W,'l.signature), true)','l.signature), false)','freeze'),
('says nothing was sent though it went',V,'problem === FROZEN && sent_tx === null','problem === FROZEN','freeze'),
('a paused link is collected',K,'await linkAwake(app, row.owner);','','freeze'),
('what is held back can’t be taken back',K,' && !stayed(row)','','freeze'),
('what is planned doesn’t say it',V,'frozen && state ===','(false as boolean) && state ===','freeze'),
('what is put in before the claim counts as handed in',K,'sent_at = NULL, sent_tx = NULL','sent_at = NULL','freeze'),
('a link can’t be signed for asks nobody',K,"    await awake(app, who.id);\n    const { promises } = app",'    const { promises } = app','freeze'),
('a frozen no is nobody’s',P,"    case 'money.frozen':\n      return frozen();\n",'','freeze+'),
]
n=int(os.environ['MACHINE']); bad=0
for i,(name,f,old,new,t) in enumerate(X):
  if name!='control' and i%6!=n: continue
  if name=='control' and i!=n%2: continue
  s=open(R+f).read()
  if name!='control' and s.count(old)!=1: print('NOT FOUND',s.count(old),name,flush=True); bad+=1; continue
  try:
    if name!='control': open(R+f,'w').write(s.replace(old,new))
    q=subprocess.run(['npx','vitest','run',f'test/{t.rstrip("+")}.test.ts'],cwd=R,env={**os.environ,'BESIDE_MONEY':'1' if t.endswith('+') else '0'},capture_output=True,text=True,timeout=600); o=q.stdout+q.stderr
  finally: open(R+f,'w').write(s)
  red=q.returncode!=0 and ' failed' in o; l=[x.strip()[:170] for x in o.splitlines() if x.strip().startswith('×')]
  print('caught' if red else 'PASSES',name,'|',l[0] if l else '',flush=True)
  if red==(name=='control'): bad+=1; print(o[-4000:],flush=True)
print('WRONG:',bad); sys.exit(1 if bad else 0)
