import os,subprocess,sys
R=os.getcwd()+'/services/svc-personal-pay/'
P='src/promises.ts';W='src/watch.ts';N='src/network.ts';V='src/views.ts';L='src/leave.ts';Y='src/payments.ts';K='src/links.ts';S='src/server.ts';U='src/purse.ts';M='drizzle/20261231160000_personal_pay_needs_a_yes.sql'
X=[('control',P,'','','beside'),('control',P,'','','two-nodes'),
('no answer counts as a yes',P,'if (err instanceof MoneyUnanswered) return null;','if (err instanceof MoneyUnanswered) return { ok: true as const, promises: [] };','beside'),
('a no leaves the signature',P,'asked_signature = NULL, signed_at = NULL, take_no = NULL','signed_at = signed_at','beside'),
('nobody asks again',P,'      await this.askAgain();\n','','beside'),
('a no ends what is being stopped',P,'AND asked_signature IS NOT NULL AND stop_asked_at IS NULL AND outcome IS NULL ORDER BY place, id','AND asked_signature IS NOT NULL AND outcome IS NULL ORDER BY place, id','beside'),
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
  if red==(name=='control'): bad+=1
print('WRONG:',bad); sys.exit(1 if bad else 0)
