import subprocess,re,sys,shutil
M=[
('a book on the new one is not looked at',"if (held === null) continue;","continue;"),
('a missing book does not matter',"if (books === undefined || first === undefined || last === undefined) return false;","if (books === undefined || first === undefined || last === undefined) continue;"),
('an older book does not matter',"if (last.timeMs < held.timeMs && !sameLevels(last, held)) return false;",""),
('a step between the two does not matter',"if (first.timeMs > held.timeMs && !sameLevels(first, held)) return false;",""),
('a broken book does not matter',"if (books.some((book) => problemOf(book) !== null)) return false;",""),
('a missing list does not matter',"if (!next.ahead.lists.has(dex)) return false","continue"),
('the old one goes at once',"if (leaving.asked.size === 0 || now - this.changedMs >= MOVING_MS) return","if (true) return"),
('the rest goes over all at once',"waiting.slice(0, Math.min(MOVED_PER_TICK, MOST_ON_BOTH - onBoth))","waiting"),
('trades end on the old one before they begin on the new one',"for (const wanted of waiting.slice(0, Math.min(MOVED_PER_TICK, MOST_ON_BOTH - onBoth))) line.ask(wanted);","for (const wanted of waiting.slice(0, Math.min(MOVED_PER_TICK, MOST_ON_BOTH - onBoth))) { line.ask(wanted); leaving.unask(wanted); }"),
('after one failure nobody tries again',"this.changeAtMs = this.clock() + Math.min(CHANGE_AGAIN_MAX_MS, CHANGE_AGAIN_MS * 2 ** this.changeTries);","this.changeAtMs = NEVER;"),
('the second one takes the markets away',"else if (line === this.next) this.putOff(why);","else if (line === this.next) this.fail(why);"),
('the old one takes the markets away when it ends',"else if (line === this.leaving) this.letGo();","else if (line === this.leaving) this.fail(why);"),
('an older book is passed on',"if (before !== null && book.timeMs < before.timeMs) return;",""),
('the messages do not count',"if (line.messages >= this.changeAfter.messages && this.changeTries === 0)","if (false)"),
('the first group stays on the old one',"if (isFirst(wanted)) line.unask(wanted);","if (false) line.unask(wanted);"),
('the chart does not hear that a market is away for a moment',"if (wanted.type === 'trades') this.charts.hears(wanted.coin, null);\n      line?.unask(wanted);","line?.unask(wanted);"),
('what the old one still carried is not asked for anew',"      line?.unask(wanted);\n    }\n    this.place();","    }"),
('charts start anew though nothing was missed',"} else if (wanted.type === 'trades' && this.leaving?.asked.has(keyOf(wanted)) !== true) {","} else if (wanted.type === 'trades') {"),
('a book from the old connection is still taken',"else if (line !== this.current) return;",""),
('a second one that never opens is waited for for ever',"if (next.open ? now - next.openedMs >= SAME_MS : now - next.startedMs >= OPEN_MS)","if (next.open && now - next.openedMs >= SAME_MS)"),
('only the newest book is handed on',"for (const book of ahead) this.takeBook","for (const book of ahead.slice(-1)) this.takeBook"),
('no books are kept beside the newest',"all.slice(Math.max(0, reached))","[book]"),
('every book is kept',"all.slice(Math.max(0, reached))","all"),
('room for only one connection at the address',"line.asked.size + first + MOST_ON_BOTH > MOST_AT_ONE_ADDRESS","false"),
('the first book is missing at the change',"for (const wanted of [...line.asked.values()]) if (isFirst(wanted)) line.unask(wanted);\n    for (const coin of this.coins.values()) {","for (const wanted of [...line.asked.values()]) if (isFirst(wanted)) line.unask(wanted);\n    for (const coin of [...this.coins.values()].slice(1)) {"),
('other marks do not matter', 'if (!line.quickPricesBroken && line.marks.get(name) !== next.marks.get(name)) return false;', ''),
('quick prices on the new one are not held', "} else if (channel === 'fastAssetCtxs') this.marksOf(next, payload, now);", '}'),
('one without quick prices takes over', 'if (next.quickPricesBroken && !line.quickPricesBroken) return false;', ''),
('the rest is never let go on the old one', "if (line === this.current && message?.method === 'subscribe' && !isFirst(message.wanted)) this.leaving?.unask(message.wanted);", ''),
('own prices leave no room for the second one', 'MOST_AT_ONE_ADDRESS - 2 * first - followed.length - MOST_ON_BOTH', 'MOST_AT_ONE_ADDRESS - first - followed.length'),
('a list or own price brings its own mark', 'mark: this.current?.marks.get(coin.name) ?? prices.mark', 'mark: prices.mark'),
('every market asks for its own prices', '(line.quickPricesBroken ? byVolume : byVolume.filter((coin) => this.hasBook(coin)))', 'byVolume'),
('without quick prices nobody asks for own ones', '(line.quickPricesBroken ? byVolume : byVolume.filter((coin) => this.hasBook(coin)))', 'byVolume.filter((coin) => this.hasBook(coin))'),
('the old marks stay without quick prices', '    line.marks.clear();\n', ''),
('nobody sees that the quick prices stand still', "if (one.asked.has('fastAssetCtxs') && now - one.marksMs >= QUICK_STILL_MS) this.withoutQuickPrices(one, 'they stood still');", ''),
]

import os,concurrent.futures as cf
ROOT=os.path.dirname(os.path.abspath(sys.argv[1])); CODE=os.path.abspath(sys.argv[1])
only=[int(x) for x in sys.argv[2:] if x!='check']
if len(sys.argv)>2 and sys.argv[2]=='check':
    src=open(CODE+'/packages/market-reader/src/reader.ts').read()
    for i,(n,a,b) in enumerate(M): print(i,src.count(a),n)
    sys.exit()
def one(i):
    n,a,b=M[i]; own=f'{ROOT}/m{i}'
    if os.path.exists(own): shutil.rmtree(own)
    os.makedirs(own+'/repo'); shutil.copytree(CODE+'/packages',own+'/repo/packages')
    f=own+'/repo/packages/market-reader/src/reader.ts'; src=open(f).read()
    if src.count(a)!=1: return i,f'BROKEN ({src.count(a)})',n,'',''
    open(f,'w').write(src.replace(a,b))
    c=open(ROOT+'/vitest.config.mjs').read().replace(re.search(r"const root = '([^']+)'",open(ROOT+'/vitest.config.mjs').read()).group(1),own+'/repo')
    open(own+'/vitest.config.mjs','w').write(c)
    os.symlink(ROOT+'/node_modules',own+'/node_modules'); os.symlink(ROOT+'/node_modules',own+'/repo/node_modules')
    o=subprocess.run(['node_modules/.bin/vitest','run','--reporter=verbose','--config','vitest.config.mjs','packages/market-reader'],cwd=own,capture_output=True,text=True,timeout=900)
    t=re.sub(r'\x1b\[[0-9;]*m','',o.stdout+o.stderr); shutil.rmtree(own)
    bad=re.findall(r'^ +× (.*)$',t,re.M)
    return i,('CAUGHT' if bad else 'MISSED ***'),n,len(bad),(bad[0][-140:] if bad else re.findall(r'Tests.*',t))
with cf.ThreadPoolExecutor(4) as p:
    for r in p.map(one,only or range(len(M))): print(*r,flush=True)
