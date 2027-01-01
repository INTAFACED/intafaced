F=[
# 1b worked out twice
('21060','1b','base/also.ts',"  const ideas = also.ideas.filter(({ run }) => tradesItself(run));","  const ideas = also.ideas;"),
('20605','1b','base/also.ts',"  if (also.unread[0]) return { is: 'cant tell', words: 'I can’t tell', line: `${also.unread[0]} can’t be read right now.`, fix: null };\n",""),
('21529','1b','ui/pay/form.ts',"stopped = way === 'pay' && (isFrozen || byThem),","stopped = way === 'pay' && byThem,"),
('21237','1b','base/also.ts',"least(add(run.limits.day, run.made.today), inAll)","least(sub(run.limits.day, lost(run.made.today)), sub(run.limits.total, lost(run.made.total)))"),
('21130','1b','base/by-name.ts',"here = sub(most, saved ?? '0'),","here = most,"),
('21967','1b','live/moves/listed.ts',"  if (isBack || !move.atMost) return { ...move, also };","  return { ...move, ...(isBack ? { also } : {}) };"),
('20668','1b','live/money/coins.ts',"  return left > ZERO && (AS_NOW.has(where) || cameUnseen(one, left, covers)) ? left : ZERO;","  return left > ZERO && AS_NOW.has(where) ? left : ZERO;"),
('21648','1b','live/risk/own.ts',"  has(rows) ? (rows.value.find(({ asset }) => asset === 'USDC')?.owed ?? '0') : null;","  has(rows) ? '0' : null;"),
# 2a
('21329','2a','ui/you/left.ts',"      (key === 'savings' && saved && saved.state !== 'off' && !saved.savings)\n","      false\n"),
('20545','2a','live/alone/shape.ts',"  leaving: r.state === 'over' && r.isOnItsWay && !r.left,","  leaving: false,"),
('20177','2a','base/next-door.ts',"  if (now.is !== 'known') return PAGES.map((one) => ({ ...one, open: null, off: now.is === 'loading' ? CHECKING : UNREAD }));","  if (now.is !== 'known') return [];"),
('21375','2a','live/money/orders-wallet.ts',"runs.missing === 'loading' ? LOADING : had ? AWAY : hadNothing ? HAD_NOTHING : null;","runs.missing === 'loading' ? LOADING : hadNothing ? HAD_NOTHING : null;"),
('21449','2a','live/money/months-kept.ts',"return isUnconnected(get) ? null : 'loading';","return 'loading';"),
('21424','2a','live/money/savings.ts',"  const unread = without === user ? null : passed ? PASSED : AWAY;","  const unread = hadNone || without === user ? null : passed ? PASSED : AWAY;"),
# 2b
('21577','2b','ui/rooms/your-ai/connect.tsx',"over: said.at < was.ends - NEAR_MS && invite?.id !== was.id ? 'ended' : 'time' }","over: 'time' }"),
('20604','2b','ui/columns/kit.tsx',".replace(LOOK_ON_DESK, LOOK_FROM_HOME)",""),
('21552','2b','ui/rooms/your-ai/idea.tsx',"            : stage === 'waiting_for_lab' && !last.went\n              ? 'there'\n              : stage","            : stage"),
('21929','2b','live/from-wallet/index.ts',"      if (asked && fate.again) {\n        if (missing !== null) return (keeps({ hash: null }), { is: 'no', why: NEVER_CAME });\n        missing = n + BROUGHT_BACK;\n      } else if (asked) missing = null;\n",""),
('20657','2b','live/orders/plans.ts',"words: cancel?.words ?? plans[i]!.words, state: 'done' }","words: plans[i]!.words, state: 'done' }"),
('21402','2b','ui/desk/one-click-go.tsx',"  const answered = said?.scope === scope && !!answersTo(said.waits, told);","  const answered = false as boolean;"),
# 1a
('20429','1a','live/from-wallet/index.ts',"about: ofUnits(is.about, pair.buy.decimals), least: ofUnits(is.least, pair.buy.decimals) } : DIFFERS;","about: q.data.expected, least: q.data.expected } : DIFFERS;"),
('20469','1a','ui/phone/room-money.tsx',"worth: freePart(p) })","worth: leavesOf(p, gaps).amount ?? '0' })"),
('21786','1a','live/from-wallet/items.ts',"return one === null ? null : eachAt(str(one));","return one === null ? null : str(roundScaled(one, 2));","import { add, compare, dec, ratio, str, ZERO } from '../../../data/decimal';","import { add, compare, dec, ratio, roundScaled, str, ZERO } from '../../../data/decimal';"),
('21521','1a','live/money/cents.ts',"    const named = place.because?.length ? 2 : 0;","    const named = 0;"),
('20432','1a','ui/lab/words.ts',"amountsIn(r)(r.net)}`","dollars(abs(r.net))}`"),
# 1c
('20501','1c','ui/phone/room-money.tsx',"        <Beside />\n",""),
('21652','1c','live/money/cash-record.ts',"bank.noAccount !== true)) return","true)) return"),
# 2d
('20664','2d','base/prices.ts',"`${now.is} ${Math.floor(now.at / 60_000)}` : now.is;","now.is : now.is;"),
('20303','2d','base/command/typed.ts',"`${m.base} at ${at(m, to)}, ${share(gap)}${since(s, m)}`, undefined, here), more }","`${m.base} at ${at(m, to)}, ${share(gap)}`, undefined, here), more }"),
# 2c
('20997','2c','live/protected/words.ts',"  places.some(open) ? null : !places.length ? SWITCHED_OFF : places.some((one) => one.state === 'unread') ? NO_ANSWER : OTHER_CONTRACT;","  places.some(open) ? null : NO_ANSWER;"),
]
