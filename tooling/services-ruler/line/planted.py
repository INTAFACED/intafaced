# planted2.py [numbers]: mistakes in how one connection takes over from another; each must fail a test
import subprocess,re,os,shutil,sys,concurrent.futures as cf
R=os.environ.get('LINE','/private/tmp/x10-line')
D='packages/market-reader/src/reader.ts'; L='packages/market-reader/src/line.ts'
M=[
('it takes over as soon as the marks are equal',L,"  return will.slice(said.length - from);","  return [];"),
('it takes over before both have said the first ones',L,"now - firstMarksMs < SEEN_BY_BOTH_MS || ",""),
('it takes over though it is behind',L," || said.length - from > will.length) return null;",") return null;"),
('it takes the first fit of several',L,"from === undefined || other !== undefined ||","from === undefined ||"),
('no matter how long the other has not said it',L,"(alone === undefined || now - alone.atMs < SEEN_BY_BOTH_MS) &&","true &&"),
('no matter how late the old one said what the first one holds',L,"(before === undefined || before.atMs < firstMarksMs + SEEN_BY_BOTH_MS)","true"),
('of what only the new one has said only the last counts',D,"for (const { marks } of more) this.tellMarks(next, marks, now);","for (const { marks } of more.slice(-1)) this.tellMarks(next, marks, now);"),
('a missing list does not matter',D,"if (!next.lists.has(dex)) return;",""),
('its newer list is thrown away',D,"if (atMs > (line.pricesMs.get(dex) ?? 0)) this.takeList(next, dex, ctxs);",""),
('an older list comes after a newer one',D,"if (atMs > (line.pricesMs.get(dex) ?? 0)) this.takeList","this.takeList"),
('the lists stay on the old one',D,"if (wanted.type === 'assetCtxs') line.unask(wanted);","if (false) line.unask(wanted);"),
('it asks for everything at once',D,"if (this.next?.open === true) this.askFirst(this.next, followed);","if (this.next?.open === true) { this.askFirst(this.next, followed); for (const coin of followed) this.next.ask({ type: 'trades', coin: coin.name }); }"),
('all comes over at once',D,"of waiting.slice(0, room)","of waiting"),
('what was just stopped does not count',D," + line.stopping + leaving.stopping",""),
('trades end on the old one before they begin on the new one',D,"      line.ask(wanted);\n    }\n    this.flush();","      line.ask(wanted);\n      if (wanted.type !== 'l2') leaving.unask(wanted);\n    }\n    this.flush();"),
('what came over stays on the old one too',D,"    this.leaving?.unask(wanted);\n    this.flush();","    this.flush();"),
('all marks come over the new one at once',D,"leaving.asked.has('fastAssetCtxs') ? leaving : this.current;","leaving.asked.has('fastAssetCtxs') && false ? leaving : this.current;"),
('a list or own price brings the mark of the other one',D,"mark: this.marksFrom(coin.name)?.marks","mark: this.current?.marks"),
('a book goes over though the new one has not said its marks',D,"    if (more === null) return;\n    this.cameOver","    this.cameOver"),
('the marks only the new one has said are lost with the book',D,"[...books, ...more].sort","[...books, ...more.slice(9)].sort"),
('they come after the books and not in their turn',D,".sort((a, b) => a.place - b.place)",""),
('a book that goes over brings the marks of all others',D,"one.marks.filter(([name]) => name === coin.name)","one.marks"),
('the marks go over though the new one is behind',D,"    if (more === null) return;\n    const names","    const names"),
('what only the new one has said is lost when the marks go over',D,"if (more === null) return;\n    const names = new Set([...this.coins.keys()]","if (more === null) return;\n    const names = new Set([...this.coins.keys()].slice(9)"),
('then it is told of the others again',D,"marks.filter(([name]) => names.has(name))","marks"),
('the quick prices stay on both until the last',D,"if (!early || this.movesAtOnce === 1 || ![...leaving.asked.values()].some(({ type }) => type === 'l2')) this.marksGoOver(now);",""),
('and in the last seconds of a minute',D,"if (!early || this.movesAtOnce","if (this.movesAtOnce"),
('after a refusal they stay on both',D,"    this.marksGoOver(this.clock());\n",""),
('and are not tried again',D,"!early || this.movesAtOnce === 1 || ","!early || "),
('they do not count as held twice',D," + (leaving.asked.has('fastAssetCtxs') ? 1 : 0)",""),
('a refusal does not matter while only they are held twice',D," && leaving?.asked.has('fastAssetCtxs') !== true",""),
('the second one opens at any time of a minute',D," || now % MINUTE_MS < OPENS_IN_A_MINUTE_MS",""),
('what it was ahead at the change is forgotten',D," - line.quickCount - more.length;"," - line.quickCount;"),
('nobody looks whether both have said the same',L,"return line.quick.at(-1)?.text === next.quick[both - 1]?.text ? next.quick.slice(both) : [];","return next.quick.slice(both);"),
('without quick prices it waits for them for ever',L,"  if (line.quickPricesBroken || next.quickPricesBroken) return [];\n",""),
('the new one asks for the quick prices anew when the old one ends',D,"      if (isFirst(wanted)) continue;\n",""),
('the marks stand still when those of the old one break',D,"    if (line === this.leaving) line.unask({ type: 'fastAssetCtxs' });\n",""),
('a book goes over though the new one is behind',D,"    if (held !== null && told < 0 && last.timeMs <= held.timeMs) return;\n",""),
('a book goes over though a state between the two can be missing',D,"    if (held !== null && held.timeMs < first.timeMs && now - move.bookMs < SEEN_BY_BOTH_MS) return;\n",""),
('the next change is put on the state of the old one',D,"    if (told === move.books.length - 1) coin.book = last;\n",""),
('it goes on through the whole minute',D,"if (!early || now < this.movesAtMs) return;","if (now < this.movesAtMs) return;"),
('of two states of one time the older one comes after the later one',D,"told < 0 && last.timeMs <= held.timeMs","told < 0 && last.timeMs < held.timeMs"),
('of what the new one said only what is not older counts',D,"told >= 0 || held === null || book.timeMs > held.timeMs);","true);"),
('only the newest book is handed on',D,"move.books.slice(told + 1)","move.books.slice(-1)"),
('the same book is told twice',D,"move.books.slice(told + 1)","move.books"),
('a wrong book of the new one counts',D,"if (book === undefined || problemOf(book) !== null) {","if (book === undefined) {"),
('one that does not come over is waited for for ever',D,"if (!this.moves.has(key) || now - sinceMs < MOVE_MS) continue;","continue;"),
('it comes before the others again',D,"      leaving.asked.delete(key);\n      leaving.asked.set(key, wanted);\n",""),
('a refusal does not matter',D,"    for (const key of this.moves.keys()) this.giveBack(current, key);\n    this.movesAtMs","    this.movesAtMs"),
('after a refusal it goes on with as many',D,"    this.movesAtOnce = 1;\n",""),
('after a refusal nobody asks for the needed ones again',D,"    line.askUnansweredAgain();\n",""),
('what was refused is never asked for again',L,"      for (const { message } of this.refused) this.enqueue('subscribe', message.wanted);\n",""),
('a second one the exchange has no room for stays',D,"if (line === next) return this.putOff('the exchange has no room for it');","if (line === next) return;"),
('the second one stays though a needed one was refused',D,"    if (next !== null) this.putOff('the exchange has no room for both');\n",""),
('the old one goes at once',D,"if (leaving.asked.size === 0 || now - this.changedMs >= MOVING_MS) return","if (true) return"),
('after one failure nobody tries again',D,"this.changeAtMs = this.clock() + Math.min(CHANGE_AGAIN_MAX_MS, CHANGE_AGAIN_MS * 2 ** this.changeTries);","this.changeAtMs = NEVER;"),
('the second one takes the markets away',D,"else if (line === this.next) this.putOff(why);","else if (line === this.next) this.fail(why);"),
('the old one takes the markets away when it ends',D,"else if (line === this.leaving) this.letGo();","else if (line === this.leaving) this.fail(why);"),
('nobody hears that a book is away when the old one ends',D,"    this.lose(books, 'the stream closed');\n",""),
('what the old one still carried is not asked for anew',D,"      line?.unask(wanted);\n      if (wanted.type === 'trades')","      if (wanted.type === 'trades')"),
('the chart does not hear that trades are missing',D,"      if (wanted.type === 'trades') this.charts.hears(wanted.coin, null);\n      const coin","      const coin"),
('charts start anew though nothing was missed',D,"    if (line !== this.carrierOf(wanted)) return;\n",""),
('an older book is passed on',D,"if (before !== null && book.timeMs < before.timeMs) return;",""),
('a list from the old one is still taken',D,"else if (line !== this.current) return;",""),
('a book both bring is taken from both',D,"if (line !== this.carrierOf({ type: 'l2', coin: coin.name })) return this.holdBook(line, coin, message);",""),
('a second one that never opens is waited for for ever',D,"if (next.open ? now - next.openedMs >= SAME_MS : now - next.startedMs >= OPEN_MS)","if (next.open && now - next.openedMs >= SAME_MS)"),
('one that never says the same is waited for for ever',D,"if (next.open ? now - next.openedMs >= SAME_MS : now - next.startedMs >= OPEN_MS)","if (!next.open && now - next.startedMs >= OPEN_MS)"),
('a list or own price brings its own mark',D,"mark: this.marksFrom(coin.name)?.marks.get(coin.name) ?? prices.mark","mark: prices.mark"),
('the old marks stay without quick prices',D,"    line.marks.clear();\n",""),
('nobody sees that the quick prices stand still',D,"if (one.asked.has('fastAssetCtxs') && now - one.marksMs >= QUICK_STILL_MS) this.withoutQuickPrices(one, 'they stood still');",""),
('somebody who leaves a book leaves it on one of the two',D,"this.lines().filter((line) => line.unask(wanted)).length > 0","[this.carrierOf(wanted)].filter((line) => line?.unask(wanted)).length > 0"),
('a book opened meanwhile is asked for on both',D,"    if (this.carrierOf(wanted) !== null) return;\n    coin.opens","    coin.opens"),
]
src={p:open(f'{R}/repo/{p}').read() for p in (D,L)}
def one(i):
    n,p,a,b=M[i]; own=f'{R}/q{i}'
    if src[p].count(a)!=1: return i,f'BROKEN {src[p].count(a)}',n
    shutil.rmtree(own,ignore_errors=True); os.makedirs(own+'/repo'); shutil.copytree(R+'/repo/packages',own+'/repo/packages',ignore=shutil.ignore_patterns('wide.test.ts','wide2.test.ts'))
    open(own+'/repo/'+p,'w').write(src[p].replace(a,b))
    open(own+'/vitest.config.mjs','w').write(open(R+'/vitest.config.mjs').read().replace(R+'/repo',own+'/repo'))
    for l in (own,own+'/repo'): os.symlink(R+'/node_modules',l+'/node_modules')
    try: o=subprocess.run(['node_modules/.bin/vitest','run','--config','vitest.config.mjs','packages/market-reader'],cwd=own,capture_output=True,text=True,timeout=600)
    except subprocess.TimeoutExpired: shutil.rmtree(own); return i,'CAUGHT',n,1,'the tests never end'
    t=re.sub(r'\x1b\[[0-9;]*m','',o.stdout+o.stderr); shutil.rmtree(own)
    bad=re.findall(r'^ +× (.*)$',t,re.M) or (['the tests did not end well'] if o.returncode else []); return i,('CAUGHT' if bad else 'MISSED ***'),n,len(bad),(bad[0][:110] if bad else re.findall('Tests.*',t))
if sys.argv[1:]==['check']:
    for i,(n,p,a,b) in enumerate(M):
        if src[p].count(a)!=1: print('BROKEN',i,src[p].count(a),n)
    sys.exit()
with cf.ThreadPoolExecutor(5) as p:
    for r in p.map(one,[int(x) for x in sys.argv[1:]] or range(len(M))): print(*r,flush=True)
