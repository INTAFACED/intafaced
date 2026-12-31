import subprocess,shutil,os,concurrent.futures as cf,sys
R=os.getcwd()+'/'; CB=R+'apps/customer/src/features/protocol/embedded-wallet'; SB=R+'services/svc-protocol/src/embedded-wallet'; WB=R+'apps/customer/src/next/live/moves/sending'
WT=['person.test.ts','sending.test.ts']
CT=['owner-transaction.test.ts','venue-deposit-lost-reply.test.ts']; PG=['sends.pg.test.ts','node-send.test.ts']
O,N,S='owner-transaction.ts','nothing-sent.ts','sends.ts'
P=[
('c','control page',N,'x','x'),
('c','no answer counts as closed',N,"said?.isOut === false && visitNow() === visit","!said?.isOut && visitNow() === visit"),
('c','told after a sign-out',N,"said?.isOut === false && visitNow() === visit","said?.isOut === false"),
('c','never closed at all',N,"await close(chainId, press).catch(() => null)","({ isOut: false as boolean })"),
('c','begun without our service',O,"  if (!all) return nothing('down');\n\n","  if (!all) return NOT_THERE;\n\n"),
('c','what went in before is called unsent',O,"{ ok: false, failure: 'replaced', neverComes: true }","{ ...NOT_THERE, failure: 'replaced' as const }"),
('c','over, though nobody can show the other one',O,"      if (!receipt || !sent || height === null) continue;\n","      if (height === null) return true;\n      if (!receipt || !sent) continue;\n"),
('c','over, though the blocks on it aren’t linked',O," || one.parentHash !== below) return false;",") return false;"),
('c','over, though the top one is asked for first',O,"(await isUnder(height, receipt.blockHash))","true"),
('c','over, though it is not deep',O,"const DEEP = 3n;","const DEEP = 1n;"),
('c','over, though this one went in too',O,"own.every((answer) => answer === null) && (await","own.every(() => true) && (await"),
('c','the same payment twice at once',O,"  `${key}:${nonce}:${to.toLowerCase()}:${quantity(value)}:${data.toLowerCase()}`;","  `${key}:${nonce}:${to.toLowerCase()}:${quantity(value)}:${data.toLowerCase()}:${crypto.randomUUID()}`;"),
('c','the same payment twice at once, only in other tabs',O,"if (typeof navigator === 'undefined' || !navigator.locks) return await work();","if (key.length > 0) return await work();"),
('c','two payments at once on one page',O,"  if (running.has(key)) return taken();\n",""),
('c','the same payment under a later number doesn’t wait',O," || one.call === call || !here.sure"," || !here.sure"),
('c','one that waits is not looked at',O,"  } else if (isSome(waits)) {","  } else if (false as boolean && isSome(waits)) {"),
('c','anything that comes back signed is handed in',O,"  if (!raw) return nothing('not_as_shown');\n","  if (!raw) return NOT_THERE;\n"),
('c','pays another signature for the one it has',O,"  const kept = here.signed.get(what);","  const kept = here.signed.get('');"),
('c','real networks go on',O,"  if (!madeWalletSendsOn(chainId)) return NOT_THERE;\n  const visit = visitNow();\n  const key = pageKey(walletId, chainId);\n  // The same","  const visit = visitNow();\n  const key = pageKey(walletId, chainId);\n  // The same"),
('c','dead ones raise the price',O,"  const holds = there.length === 0 && next > BigInt(nonce) ? before : there;","  const holds = before;"),
('c','a stuck one is signed the same again',O,"      here.little = nonce;\n    }\n    return LOST;","    }\n    return LOST;"),
('c','a stuck one is kept for good',O,"    if (isStuck) {\n      here.signed.delete(what);\n","    if (isStuck) {\n"),
('c','an old signature after another one took the number',O,"if ((here.signed.get(what)?.one.at ?? 0) <= other[0].at) here.signed.delete(what);",""),
('c','signed twice for the later one',O,"if ((here.signed.get(what)?.one.at ?? 0) <= other[0].at) here.signed.delete(what);","here.signed.delete(what);"),
('c','a failed load counts as proof',O,"if (!viem) return nothing(pressed, 'down');","if (!viem) return NOT_THERE;"),
('c','a number given back though this page called it sent',O,"BigInt(nonce) < next && !held.has(nonce)","BigInt(nonce) < next"),
('c','a number given back at once',O,"isSome(waiting) && now() >= waitsUntil(waiting)","isSome(waiting)"),
('c','nothing waits, though our service handed one in',O,"  if (!isSome(handed)) return next > used;\n","  if (!isSome(handed) || next <= used) return next > used;\n"),
('c','nothing waits beside one that this page called sent',O,"  return !isOne || handed.some(isSure) ||","  return !isOne ||"),
('c','a look closes a press of the same page',O,"      // It is pressed right now.\n      async () => LOST,","      () => nothingSent((...one) => deps.door.close(...one), { chainId, press, visit }, 'replaced'),"),
('c','a look says "never sent" without closing',O,"      () => nothingSent((...one) => deps.door.close(...one), { chainId, press, visit }, 'replaced'),\n      // It is","      async () => ({ ...NOT_THERE, failure: 'replaced' as const }),\n      // It is"),
('c','testers: goes on after a sign-out','test-provider-client.ts',"      if (left()) return LEFT;\n      if (!done","      if (!done"),
('w','control screens','send.ts','x','x'),
('w','the network is asked about a made wallet','send.ts',"    if (deps.ours(one.owner)) return foundOurs(kept, one);\n",""),
('w','unknown counts as never','send.ts',"    if (fate.is === 'unknown') {","    if (fate.is === 'unknown' && false as boolean) {"),
('w','one payment is told as two','send.ts',"kept.list().some((each) => each.id !== one.id && each.tx === hash)","false as boolean"),
('w','over at the first block','send.ts',"BigInt(head) - block >= DEEP","BigInt(head) - block >= 0n"),
('w','the older row says where the money isn’t','rows.ts',"one.tx === null ? { where: here, words: stands }","one.tx !== undefined ? { where: here, words: stands }"),
('s','control service',S,'x','x'),
('s','a closed one goes in',S,"              AND hash IS NULL AND closed_at IS NULL AND opened_at >","              AND hash IS NULL AND opened_at >"),
('s','an old one goes in',S," AND opened_at > clock_timestamp() - ${OPEN_MS} * interval '1 millisecond'`;\n      return","`;\n      return"),
('s','another payment than was pressed goes in',S," AND nonce = ${one.nonce} AND call = ${one.call}\n","\n"),
('s','for another wallet',S,"            WHERE wallet = ${wallet} AND chain_id = ${of.chainId} AND id = ${id} AND nonce","            WHERE chain_id = ${of.chainId} AND id = ${id} AND nonce"),
('s','a second try is forgotten like the first',S,"AND hash = ${hash} AND tries = 1`","AND hash = ${hash}`"),
('s','a closed one is opened again',S,"      if (known) return known.is_closed ? 'closed' : 'open';\n","      if (known && !known.is_closed) return 'open';\n      if (known) await sql`DELETE FROM protocol.wallet_sends WHERE wallet = ${wallet} AND id = ${id}`;\n"),
('s','closing one that it never saw leaves no trace',S,"        ON CONFLICT (wallet, chain_id, id) DO NOTHING`;","        ON CONFLICT (wallet, chain_id, id) DO NOTHING`;\n      await sql`DELETE FROM protocol.wallet_sends WHERE id = ${id} AND opened_at = closed_at`;"),
('s','what the node turned down can go in again',S,"handed_in_at = NULL, tries = 0,\n          closed_at = clock_timestamp()","handed_in_at = NULL, tries = 0"),
('s','closed ones are swept at once',S,"const KEPT_MS = 7 * 86_400_000;","const KEPT_MS = 1_000;"),
('s','closing says nothing is out',S,"      return { isOut: out.length > 0 };","      return { isOut: false };"),
('s','an unread one closes all of its number',S,"AND (id = ${id} OR (nonce = ${nonce} AND call = ${call}))","AND (id = ${id} OR (nonce = ${nonce} AND (${call}::text IS NULL OR call = ${call})))"),
('s','two of a number stay open',S,"        UPDATE protocol.wallet_sends SET closed_at = clock_timestamp()\n        WHERE wallet = ${wallet} AND chain_id = ${chainId} AND nonce = ${nonce} AND hash IS NULL","        UPDATE protocol.wallet_sends SET closed_at = clock_timestamp()\n        WHERE wallet = ${wallet} AND chain_id = ${chainId} AND nonce = -1 AND hash IS NULL"),
('s','not one after another',S,"      await sql`SELECT pg_advisory_xact_lock(hashtext(${`protocol.wallet_sends:${wallet}:${of.chainId}`}))`;\n",""),
('s','a list that ends',S,"        ORDER BY handed_in_at DESC, nonce DESC`","        ORDER BY handed_in_at DESC, nonce DESC LIMIT 20`"),
('s','memory: closed goes in',S,"if (!row) return 'closed';","if (!row) return 'handed in';"),
('s','memory: a closed one is opened again',S,"    if (known) return known.isClosed ? 'closed' : 'open';\n","    if (known) return ((known.isClosed = false), 'open');\n"),
('s','sender doesn’t turn it away','node-send.ts',"if ((await sends.handIn(of, id, one)) === 'closed')","if ((await sends.handIn(of, id, one)) === ('x' as string))"),
('s','a closed press is told as open','router.ts',"if ((await sends.open({ ...press, wallet: address })) === 'closed') throw closedAlready();","await sends.open({ ...press, wallet: address });"),
('s','anybody opens for any wallet','router.ts',"const { address } = await theirs(walletOf, ctx.principal.userId, press.wallet);","const address = press.wallet as Address;"),
('s','anybody closes for any wallet','router.ts',"wallet: (await theirs(walletOf, ctx.principal.userId, input.wallet)).address })),","wallet: input.wallet as Address })),"),
('s','anybody reads any wallet','router.ts',"wallet: (await theirs(walletOf, ctx.principal.userId, wallet)).address }, from)","wallet: wallet as Address }, from)"),
('s','underpriced locks the wallet','node-send.ts',"      await sends.neverWent(of, hash);\n",""),
('p','a wallet of ours without a provider is a brought one','pay.ts',"  if (!own?.wallet) return null;","  if (!own?.wallet || !own.provider) return null;"),
('p','nobody said yet whose it is, so it is a brought one','pay.ts',"made.read() === null ? { is: 'unknown', words: null } : null","null"),
]
def run(i):
  k,name,f,old,new=P[i]; b={'c':CB,'s':SB,'w':WB,'p':WB}[k]; d=f'{b}-plant{i}'
  shutil.rmtree(d,ignore_errors=True); shutil.copytree(b,d); tests={'c':CT,'s':PG,'w':WT,'p':['pay.test.ts']}[k]
  r=f'{R}services/svc-protocol/src/router-plant{i}.ts'
  try:
    p=f'{d}/{f}'; s=open(p).read()
    if 'control' not in name:
      if s.count(old)!=1: return f'NOT FOUND {s.count(old)} {name}'
      open(p,'w').write(s.replace(old,new))
    if k=='s':
      t=f'{d}/node-send.test.ts'; x=open(t).read().replace("'../router.js'",f"'../router-plant{i}.js'"); open(t,'w').write(x)
      open(r,'w').write(open(R+'services/svc-protocol/src/router.ts').read().replace("./embedded-wallet/",f"./embedded-wallet-plant{i}/"))
    cwd=R+('services/svc-protocol' if k=='s' else 'apps/customer')
    q=subprocess.run(['nice','npx','vitest','run']+[os.path.relpath(f'{d}/{t}',cwd) for t in tests],cwd=cwd,capture_output=True,text=True,timeout=600,env={**os.environ,'TEST_DATABASE_URL':'postgres://intafaced:intafaced@127.0.0.1:55439/intafaced_test'})
    o=q.stdout+q.stderr; l=[x.strip()[:150] for x in o.splitlines() if x.strip().startswith('×') or 'AssertionError' in x]
    return ('caught ' if q.returncode and ' failed' in o else 'PASSES ')+name+'  | '+(l[0] if l else o[-160:].replace('\n',' '))
  finally:
    shutil.rmtree(d,ignore_errors=True)
    if os.path.exists(r): os.remove(r)
M=int(os.environ['MACHINE'])
idx=[i for i,p in enumerate(P) if 'control' in p[1] or i%8==M]
bad=0
for r in map(run,idx):
  print(r.replace("::error","").replace("\x1b","")[:200],flush=True)
  if (r.startswith('caught'))==('control' in r.split('|')[0]): bad+=1
print('WRONG:',bad)
sys.exit(1 if bad else 0)
