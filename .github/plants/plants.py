import subprocess,shutil,os,concurrent.futures as cf,sys
R=os.getcwd()+'/'; CB=R+'apps/customer/src/features/protocol/embedded-wallet'; SB=R+'services/svc-protocol/src/embedded-wallet'
CT=['owner-transaction.test.ts','venue-deposit-lost-reply.test.ts']; PG=['sends.pg.test.ts','node-send.test.ts']
O,N,S='owner-transaction.ts','nothing-sent.ts','sends.ts'
P=[
('c','control page',N,'x','x'),
('c','no answer counts as closed',N,"said?.isOut === false && visitNow() === visit","!said?.isOut && visitNow() === visit"),
('c','told after a sign-out',N,"said?.isOut === false && visitNow() === visit","said?.isOut === false"),
('c','never closed at all',N,"await close(chainId, press).catch(() => null)","({ isOut: false as boolean })"),
('c','begun without our service',O,"  if (!all) return nothing('down');\n\n","  if (!all) return NOT_THERE;\n\n"),
('c','what went in before is called unsent',O,"{ ok: false, failure: 'replaced', neverComes: true }","{ ...NOT_THERE, failure: 'replaced' as const }"),
('c','over, though this very one is in a block',O,"    if (those.some(({ isIts, receipt }) => isIts && receipt !== null)) return false;\n",""),
('c','over, though nobody can show the other one',O,"(isOurs || (await isUsedUnder(FAR)))","true"),
('c','over, though the block was replaced meanwhile',O," && (await block()) === first && !left()"," && !left()"),
('c','over, though it is not deep',O,"const DEEP = 3n;","const DEEP = 0n;"),
('c','the same payment twice at once',O,"    `${key}:${nonce}:${to.toLowerCase()}:${value}:${data.toLowerCase()}`,","    `${key}:${crypto.randomUUID()}`,"),
('c','the same payment twice at once, only in other tabs',O,"if (typeof navigator === 'undefined' || !navigator.locks) return await work();","if (key.length > 0) return await work();"),
('c','two payments at once on one page',O,"  if (running.has(key)) return taken();\n",""),
('c','the same payment under a later number doesn’t wait',O," || one.call === call || !here.sure"," || !here.sure"),
('c','one that waits is not looked at',O,"  } else if (isSome(waits)) {","  } else if (false as boolean && isSome(waits)) {"),
('c','anything that comes back signed is handed in',O,"  if (!raw) return nothing('not_as_shown');\n","  if (!raw) return NOT_THERE;\n"),
('c','pays another signature for the one it has',O,"  const kept = here.signed.get(what);","  const kept = here.signed.get('');"),
('c','real networks go on',O,"  if (!madeWalletSendsOn(chainId)) return NOT_THERE;\n",""),
('c','testers: goes on after a sign-out','test-provider-client.ts',"      if (left()) return LEFT;\n      if (!done","      if (!done"),
('s','control service',S,'x','x'),
('s','a closed one goes in',S,"AND hash IS NULL AND opened_at > ","AND opened_at > "),
('s','an old one goes in',S,"AND hash IS NULL AND opened_at > ${new Date(one.at.getTime() - OPEN_MS).toISOString()}`","AND hash IS NULL`"),
('s','another payment than was pressed goes in',S," AND nonce = ${one.nonce} AND call = ${one.call}\n","\n"),
('s','for another wallet',S,"WHERE id = ${id} AND wallet = ${wallet.toLowerCase()} AND chain_id","WHERE id = ${id} AND chain_id"),
('s','a second try is forgotten like the first',S,"AND hash = ${hash} AND tries = 1`","AND hash = ${hash}`"),
('s','closing forgets what went in',S,"(${call}::text IS NULL OR call = ${call})\n          AND hash IS NULL`;","(${call}::text IS NULL OR call = ${call})`;"),
('s','closing says nothing is out',S,"      isOut = out.length > 0;","      isOut = false;"),
('s','two of a number stay open',S,"(nonce = ${nonce} OR opened_at <=","(opened_at <="),
('s','not one after another',S,"      await sql`SELECT pg_advisory_xact_lock(hashtext(${`protocol.wallet_sends:${of.wallet.toLowerCase()}:${of.chainId}`}))`;\n",""),
('s','a list that ends',S,"        ORDER BY handed_in_at DESC, nonce DESC`","        ORDER BY handed_in_at DESC, nonce DESC LIMIT 20`"),
('s','memory: closed goes in',S,"if (!row) return 'closed';","if (!row) return 'handed in';"),
('s','memory: closing forgets what went in',S,"this.drop(its.filter((row) => !row.one));","this.drop(its);"),
('s','sender doesn’t turn it away','node-send.ts',"if ((await sends.handIn(of, id, one)) === 'closed')","if ((await sends.handIn(of, id, one)) === ('x' as string))"),
('s','anybody opens for any wallet','router.ts',"const { address } = await theirs(walletOf, ctx.principal.userId, press.wallet);","const address = press.wallet as Address;"),
('s','anybody closes for any wallet','router.ts',"wallet: (await theirs(walletOf, ctx.principal.userId, input.wallet)).address })),","wallet: input.wallet as Address })),"),
('s','anybody reads any wallet','router.ts',"wallet: (await theirs(walletOf, ctx.principal.userId, wallet)).address }, from)","wallet: wallet as Address }, from)"),
('s','underpriced locks the wallet','node-send.ts',"      await sends.neverWent(of, hash);\n",""),
]
def run(i):
  k,name,f,old,new=P[i]; b=CB if k=='c' else SB; d=f'{b}-plant{i}'
  shutil.rmtree(d,ignore_errors=True); shutil.copytree(b,d); tests=CT if k=='c' else PG
  r=f'{R}services/svc-protocol/src/router-plant{i}.ts'
  try:
    p=f'{d}/{f}'; s=open(p).read()
    if 'control' not in name:
      if s.count(old)!=1: return f'NOT FOUND {s.count(old)} {name}'
      open(p,'w').write(s.replace(old,new))
    if k=='s':
      t=f'{d}/node-send.test.ts'; x=open(t).read().replace("'../router.js'",f"'../router-plant{i}.js'"); open(t,'w').write(x)
      open(r,'w').write(open(R+'services/svc-protocol/src/router.ts').read().replace("./embedded-wallet/",f"./embedded-wallet-plant{i}/"))
    cwd=R+('apps/customer' if k=='c' else 'services/svc-protocol')
    q=subprocess.run(['nice','npx','vitest','run']+[os.path.relpath(f'{d}/{t}',cwd) for t in tests],cwd=cwd,capture_output=True,text=True,timeout=600,env={**os.environ,'TEST_DATABASE_URL':'postgres://intafaced:intafaced@127.0.0.1:55439/intafaced_test'})
    o=q.stdout+q.stderr; l=[x.strip()[:150] for x in o.splitlines() if x.strip().startswith('×') or 'AssertionError' in x]
    return ('caught ' if q.returncode and ' failed' in o else 'PASSES ')+name+'  | '+(l[0] if l else o[-160:].replace('\n',' '))
  finally:
    shutil.rmtree(d,ignore_errors=True)
    if os.path.exists(r): os.remove(r)
M=int(os.environ['MACHINE'])
idx=[i for i,p in enumerate(P) if 'control' in p[1] or i%4==M]
bad=0
for r in map(run,idx):
  print(r.replace("::error","").replace("\x1b","")[:200],flush=True)
  if (r.startswith('caught'))==('control' in r.split('|')[0]): bad+=1
print('WRONG:',bad)
sys.exit(1 if bad else 0)
