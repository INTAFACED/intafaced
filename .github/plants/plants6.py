import subprocess,os,sys
R=os.getcwd()+'/'; C='apps/customer/src/'; E=C+'features/protocol/embedded-wallet/'; L=C+'next/live/'
B,W,F='packages/contracts/src/in-a-block.ts',E+'what-became.ts',L+'from-wallet/index.ts'
G='services/svc-onchain-desk/src/domain/begun.ts'; S=L+'moves/sending/'
tw,tf,ts,tp,tg=['apps/customer',E+'what-became.test.ts'],['apps/customer',L+'from-wallet/from-wallet.test.ts'],['apps/customer',S],['apps/customer',L+'protected'],['services/svc-onchain-desk','services/svc-onchain-desk/test/memory/begun.test.ts']
P=[
('control',W,'x','x',tw),
('one block is deep',B,'export const DEEP = 3n;','export const DEEP = 1n;',tw),
('blocks that don’t hang together',B,' || one.parentHash !== below) return false;',') return false;',tw),
('turned down at once',B,'(await isUnder(ask, height, receipt.blockHash))','true',tw),
('an answer about another one counts',B,"typeof said === 'string' && said.toLowerCase() === hash.toLowerCase() ?","typeof said === 'string' ?",tw),
('no answer about a hash is passed over',W,'    if (!at) return waits(hash);\n    if (at.is !==',"    if (at && at.is !==",tw),
('replaced at once',W,'(await isUnder(ask, it.height, it.blockHash)) ?','(true as boolean) ?',tw),
('never looks what has its number',W,'const it = await ownerOf(ask, address, nonce);','const it = (await ownerOf(ask, address, -1)) as Found | null;',tw),
('one sent anew isn’t known',W,'wordsOf({ ...it.call, chainId: call.chainId }) === wordsOf(call)','(false as boolean)',tw),
('nobody says whether it is there, and it goes on',W,'  if (there && does === null) return waits(hash);\n','',tw),
('one on its way is unseen',W,"sent === BigInt(nonce) ? { is: 'unseen' } : waits(hash)","{ is: 'unseen' }",tw),
('one behind a gap is unseen',W,"sent === BigInt(nonce) ?","sent <= BigInt(nonce) ?",tw),
('replaced by the count alone',W,'settled !== null && settled > BigInt(nonce)','used > BigInt(nonce)',tw),
('ours: another one did the same',W,'    if (await isThere()) return DONE;\n','',tw),
('one that takes no number goes like the next',W,'taking === null || nonce !== BigInt(taking)','taking !== null && nonce !== BigInt(taking)',tw),
('blocks that can be taken back don’t count',W,'settled >= used ? []','settled <= used ? []',tw),
('an older one of a number doesn’t count',W,'  if (those.some(({ call }) => call !== those[0]!.call)) return false;\n','',tw),
('no answer is a yes',W,'answers.includes(null) || !stands ? null : false','false',tw),
('a signed order beside one on its way',F,'const taking = bySending ? await deps.next(wallet, chainId) : null;','const taking = await deps.next(wallet, chainId);',tf),
('nothing is asked before a signed order leaves',F,'const waits = await nothingElse(wallet, d.chainId, gone);','const waits = null as Refused | null;',tf),
('it stops without a look',F,'now.nonce !== null && isOut(','now.nonce !== null && (false as boolean) && isOut(',tf),
('nothing was sent, though something was',F,"'$1othing more was sent'","'$1othing was sent'",tf),
('the old one isn’t looked for again',F,'(last && g.before ?','(last && g.before && (false as boolean) ?',tf),
('the service isn’t told whose place it takes',F,'          ...(g.instead === undefined ? {} : { instead: g.instead }),\n','',tf),
('a replaced one is in the wallet',S+'rows.ts',"ended === 'never' || ended === 'unseen'","ended !== 'once'",ts),
('unseen at once',S+'send.ts',"fate.is === 'unseen' && now() - (one.sentAt ?? one.at) >= WALLET_MS","fate.is === 'unseen'",ts),
('nobody said yet whose it is',S+'pay.ts','const notSaid = (address: string): boolean => made.read() === null && !ours(address);','const notSaid = (address: string): boolean => made.read() === undefined && !ours(address);',ts),
('protected money beside one on its way',L+'protected/index.ts',"if (state !== 'waiting' && (urgent || (isEither && ahead === 0))) return null;","return null;",tp),
('protected money the same twice with a lower number',L+'protected/index.ts',"(nonce < one.nonce && one.data !== data)","nonce < one.nonce",tp),
('protected money beside something else that waits',L+'protected/index.ts',"(isEither && ahead === 0)","isEither",tp),
('two get its place',G,'      if (put.length === 0) throw putAway();\n','',tg),
('the place of one that is there',G,'    await notThere(tx, { wallet, account }, line);\n','',tg),
('its own second question is a no',G,'old = own || of.instead === undefined ?','old = of.instead === undefined ?',tg),
('the service looks for the last one alone',G,'await notThere(tx, { wallet, account }, line);','await notThere(tx, { wallet, account }, line.slice(-1));',tg),
('the service keeps the last one alone',G,'[...((await lineOf(old)) ?? []), old]','[old]',tg),
('one that is there is put away',G,'WHERE plan = ANY(${[...ids]}) AND account = ${account}','WHERE plan = ANY(${[...ids]}) AND account = ${wallet}',tg),
('the page looks for the last one alone',F,'before: [...earlier, instead].map(','before: [instead].map(',tf),
('nothing was ordered, by one that went on',F,"'Nothing more was ordered.'","'Nothing was ordered.'",tf),
]
P+=[
('read below a block that is gone',W,'answers.includes(null) || !stands ? null : false','answers.includes(null) ? null : false',tw),
('a used one that is found nowhere is passed over',W,'(those.length > 0 || !rows)','those.length > 0',tw),
('a number past what the network counts is free',W,'  if (taking !== null && BigInt(taking) > sent) return true;\n','',tw),
('put away, whatever became of the old one',F,'said === PUT_AWAY && g.before ?','said === PUT_AWAY && (false as boolean) && g.before ?',tf),
('do it again, though the old one is there',F,'const other = last && g.before &&','const other = last && (false as boolean) && g.before &&',tf),
]
def run(p):
  name,f,old,new,(cwd,*tests)=p; s=open(R+f).read()
  if 'control' not in name and s.count(old)!=1: return f'NOT FOUND {s.count(old)} {name}'
  try:
    if 'control' not in name: open(R+f,'w').write(s.replace(old,new))
    if f==B: subprocess.run(['pnpm','turbo','run','build','--filter=@intafaced/contracts','--output-logs=errors-only'],cwd=R,check=True)
    q=subprocess.run(['npx','vitest','run']+[os.path.relpath(t,cwd) for t in tests],cwd=R+cwd,capture_output=True,text=True,timeout=600)
    o=q.stdout+q.stderr; l=[x.strip()[:150] for x in o.splitlines() if x.strip().startswith('×') or 'AssertionError' in x]
    return ('caught ' if q.returncode and ' failed' in o else 'PASSES ')+name+'  | '+(l[0] if l else o[-160:].replace('\n',' '))
  finally:
    open(R+f,'w').write(s)
    if f==B: subprocess.run(['pnpm','turbo','run','build','--filter=@intafaced/contracts','--output-logs=errors-only'],cwd=R,check=True)
M=int(os.environ['MACHINE']); bad=0
for i,p in enumerate(P):
  if p[0]!='control' and i%8!=M: continue
  r=run(p); print(r.replace('\x1b','')[:260],flush=True)
  if r.startswith('caught')==(p[0]=='control'): bad+=1
print('WRONG:',bad); sys.exit(1 if bad else 0)
