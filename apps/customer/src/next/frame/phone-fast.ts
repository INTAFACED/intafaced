/**
 * Experimental thin interactive phone shell (D2).
 *
 * Runs directly from boot.ts on phone loads (!isNew && !held) with zero React/Zod/store dependencies:
 * - Renders an interactive dark-glass shell with 0 ms dock & search intent capture.
 * - Reuses the in-flight auth.refresh response, verifies embeddedWallet.status for that exact userId,
 *   and fetches authoritative server figures in a single /api/v1/together call.
 * - Never renders unverified/other-user data, never executes trade/money writes, and hands over
 *   seamlessly the moment the full React phone tree renders live authoritative content into #root.
 */
import { ROOMS } from '../ui/phone/dock-rooms';

const NAMES: Readonly<Record<string, string>> = {
  BTC: 'Bitcoin',
  ETH: 'Ethereum',
  SOL: 'Solana',
  ZEC: 'Zcash',
  XRP: 'XRP',
  BNB: 'BNB',
  DOGE: 'Dogecoin',
  ADA: 'Cardano',
  HYPE: 'Hyperliquid',
  LINK: 'Chainlink',
  SUI: 'Sui',
  AVAX: 'Avalanche',
  ARB: 'Arbitrum',
  OP: 'Optimism',
  LTC: 'Litecoin',
  GOLD: 'Gold',
  CL: 'US Oil',
  SP500: 'S&P 500',
  TSLA: 'Tesla',
  AAPL: 'Apple',
  NVDA: 'Nvidia',
};

const CSS = `
#ifc-fast{position:fixed;inset:0;z-index:2;background:#020303;color:#f3f6f5;font:500 14px/1.35 Glass,Inter,system-ui,sans-serif;-webkit-font-smoothing:antialiased;display:flex;flex-direction:column;overflow:hidden}
#ifc-fast *{box-sizing:border-box;margin:0}
#ifc-fast .f-scroll{flex:1;overflow-y:auto;padding:calc(env(safe-area-inset-top,0px) + 12px) 12px 132px}
#ifc-fast .f-top{display:flex;align-items:center;justify-content:space-between;height:34px;margin-bottom:14px}
#ifc-fast .f-top img{width:24px;height:24px}
#ifc-fast .f-live{font-size:11px;color:rgba(210,224,219,.72);display:inline-flex;align-items:center;gap:6px}
#ifc-fast .f-live i{width:6px;height:6px;border-radius:50%;background:#35d07f;display:inline-block}
#ifc-fast .f-hero{padding:6px 4px 16px}
#ifc-fast .f-hero small{display:block;font-size:12px;color:rgba(210,224,219,.62);margin-bottom:4px}
#ifc-fast .f-hero h1{font-size:34px;font-weight:600;letter-spacing:-.03em;font-variant-numeric:tabular-nums}
#ifc-fast .f-acts{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:14px}
#ifc-fast .f-acts button{height:44px;border:0;border-radius:10px;background:#0b100e;color:#f3f6f5;font:540 13px/1 inherit;box-shadow:inset 0 1px rgba(248,250,249,.19),inset 0 0 0 1px rgba(248,250,249,.07);cursor:pointer}
#ifc-fast .f-acts button.lit{background:rgba(210,224,219,.16)}
#ifc-fast .f-pane{background:#0b100e;border-radius:11px;padding:12px 14px;margin-bottom:10px;box-shadow:inset 0 1px rgba(248,250,249,.19),inset 0 0 0 1px rgba(248,250,249,.06)}
#ifc-fast .f-ttl{display:flex;justify-content:space-between;align-items:center;font-size:12px;color:rgba(210,224,219,.65);margin-bottom:8px}
#ifc-fast .f-ttl h2{font-size:13px;font-weight:580;color:#f3f6f5}
#ifc-fast .f-row{display:flex;align-items:center;justify-content:space-between;padding:9px 0;border-top:1px solid rgba(248,250,249,.06)}
#ifc-fast .f-row:first-of-type{border-top:0}
#ifc-fast .f-l b{display:block;font-size:14px;font-weight:560}
#ifc-fast .f-l small{display:block;font-size:12px;color:rgba(210,224,219,.58)}
#ifc-fast .f-r{text-align:right;font-variant-numeric:tabular-nums}
#ifc-fast .f-r b{display:block;font-size:14px;font-weight:560}
#ifc-fast .f-r small{display:block;font-size:12px;color:rgba(210,224,219,.62)}
#ifc-fast .up{color:#49d98c!important}
#ifc-fast .dn{color:#f06c75!important}
#ifc-fast .f-dock{position:fixed;left:10px;right:10px;bottom:max(10px,calc(env(safe-area-inset-bottom,0px) - 8px));height:104px;padding:6px;border-radius:11px;background:#0b100e;box-shadow:inset 0 1px rgba(248,250,249,.19),inset 0 0 0 1px rgba(248,250,249,.08);display:flex;flex-direction:column;gap:5px}
#ifc-fast .f-search{height:42px;border-radius:5px;background:rgba(3,5,4,.45);box-shadow:0 0 0 1px rgba(210,224,219,.17);padding:0 12px;color:rgba(230,239,236,.75);font:inherit;font-size:13px;display:flex;align-items:center;border:0;text-align:left;cursor:pointer}
#ifc-fast .f-tabs{display:flex;flex:1}
#ifc-fast .f-tabs button{flex:1;border:0;background:transparent;color:rgba(210,224,219,.6);font:530 10px/12px inherit;display:grid;justify-items:center;align-content:center;gap:2px;border-radius:5px;cursor:pointer}
#ifc-fast .f-tabs button.on{background:rgba(210,224,219,.1);box-shadow:inset 0 0 0 .7px rgba(248,250,249,.36);color:rgba(248,250,249,.97)}
#ifc-fast .f-tabs svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.35;stroke-linecap:round;stroke-linejoin:round}
`;

function esc(s: string): string {
  return s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/** Exact decimal-string dollar formatter (no IEEE-754 float drift on balances/equity). */
function fmtUsd(raw: string | undefined | null, signed = false): string {
  if (!raw || !/^-?\d+(?:\.\d+)?$/.test(raw.trim())) return '–';
  const s = raw.trim();
  const neg = s.startsWith('-');
  const [intPart, fracPart = ''] = (neg ? s.slice(1) : s).split('.');
  const frac3 = (fracPart + '000').slice(0, 3);
  let cents = BigInt(intPart || '0') * 100n + BigInt(frac3.slice(0, 2));
  if (Number(frac3[2]) >= 5) cents += 1n;
  const whole = (cents / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const rem = (cents % 100n).toString().padStart(2, '0');
  const prefix = neg ? '−$' : signed && cents > 0n ? '+$' : '$';
  return `${prefix}${whole}.${rem}`;
}

/** Exact decimal-string market price formatter matching significant figures. */
function fmtPrice(raw: string | undefined | null): string {
  if (!raw || !/^-?\d+(?:\.\d+)?$/.test(raw.trim())) return '–';
  const s = raw.trim();
  const [intPart = '0', fracPart = ''] = s.split('.');
  const whole = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  if (intPart.length >= 5) return whole;
  if (intPart.length >= 4) return fracPart ? `${whole}.${fracPart.slice(0, 1)}` : whole;
  if (intPart.length >= 2) return fracPart ? `${whole}.${fracPart.slice(0, 2)}` : whole;
  return fracPart ? `${whole}.${fracPart.slice(0, 4)}` : whole;
}

function fmtPct(raw: string | undefined | null): { text: string; cls: string } {
  if (!raw) return { text: '', cls: '' };
  const n = Number(raw);
  if (!Number.isFinite(n)) return { text: '', cls: '' };
  const p = n * 100;
  return { text: `${p >= 0 ? '+' : '−'}${Math.abs(p).toFixed(2)}%`, cls: p > 0 ? 'up' : p < 0 ? 'dn' : '' };
}

function baseOf(sym: string): string {
  return sym.replace(/-(?:PERP|USDC|USD|SPOT)$/i, '');
}

function coinName(base: string): string {
  return NAMES[base.toUpperCase()] ?? base;
}

interface SummaryVal {
  equity?: string;
  free?: string;
}
interface PosVal {
  symbol: string;
  side: string;
  size: string;
  markPrice?: string;
  entryPrice?: string;
  unrealisedPnl?: string;
  leverageBps?: number;
  margin?: string;
}
interface BalVal {
  asset: string;
  total?: string;
  free?: string;
}
interface OrderVal {
  symbol: string;
  price?: string;
  reduceOnly?: boolean;
  trigger?: { price?: string; triggerPrice?: string };
}
interface TickerVal {
  symbol?: string;
  last?: string;
  changePct?: string;
  quoteVolume?: string;
}
interface MarketRow {
  symbol: string;
  baseAsset?: string;
  kind?: string;
  mark?: { known?: boolean; value?: string };
}

function unpackMarkets(raw: unknown): MarketRow[] {
  if (Array.isArray(raw)) return raw as MarketRow[];
  const t = raw as { TABLE?: string[][]; rows?: unknown[][] } | null;
  if (t?.TABLE && Array.isArray(t.rows)) {
    return t.rows.map((r) => {
      const cols = t.TABLE![r[0] as number] ?? [];
      const o: Record<string, unknown> = {};
      for (let i = 0; i < cols.length; i++) o[cols[i]!] = r[i + 1];
      return o as unknown as MarketRow;
    });
  }
  return [];
}

function togetherUrl(asks: string[]): string {
  return `/api/v1/together?${asks.map((a) => `ask=${encodeURIComponent(a).replaceAll('%2F', '/').replaceAll('%3F', '?').replaceAll('%3D', '=')}`).join('&')}`;
}

export default function phoneFast(): void {
  if (typeof document === 'undefined' || document.getElementById('ifc-fast')) return;
  const path = location.pathname.replace(/(.)\/+$/, '$1');
  if (!/^\/(?:home|trade|money|money\/activity)?$/.test(path)) return;

  type FastRoom = 'home' | 'markets' | 'money' | 'activity';
  const initialRoom: FastRoom =
    window.__ifcIntent?.room === 'markets' || path === '/trade'
      ? 'markets'
      : window.__ifcIntent?.room === 'money' || path === '/money'
        ? 'money'
        : window.__ifcIntent?.room === 'activity' || path === '/money/activity'
          ? 'activity'
          : 'home';

  let activeRoom: FastRoom = initialRoom;
  let closed = false;
  let verifiedAccount = false;
  let summary: SummaryVal | null = null;
  let positions: PosVal[] | null = null;
  let balances: BalVal[] | null = null;
  let openOrders: OrderVal[] | null = null;
  let tickers: Record<string, TickerVal> | null = null;
  let markets: MarketRow[] | null = null;

  const style = document.createElement('style');
  style.id = 'ifc-fast-css';
  style.textContent = CSS;
  document.head.append(style);

  const root = document.createElement('div');
  root.id = 'ifc-fast';
  const scroll = document.createElement('div');
  scroll.className = 'f-scroll';
  const dock = document.createElement('div');
  dock.className = 'f-dock';
  root.append(scroll, dock);

  const mountEl = () => {
    if (closed || root.isConnected) return;
    if (document.body) document.body.append(root);
    else document.addEventListener('DOMContentLoaded', mountEl, { once: true });
  };

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (checkRaf) cancelAnimationFrame(checkRaf);
    obs.disconnect();
    root.remove();
    style.remove();
    (window as { __ifcFastHandoverAt?: number }).__ifcFastHandoverAt = performance.now();
  };

  // Watch ONLY #root (not document.documentElement) and read zero-layout textContent throttled to rAF.
  let checkRaf = 0;
  const checkHandover = () => {
    checkRaf = 0;
    if (closed) return;
    const r = document.getElementById('root');
    const ph = r?.querySelector('.ph');
    if (!ph) return;
    const txt = ph.textContent ?? '';
    const ready =
      activeRoom === 'markets'
        ? /Zcash/.test(txt) && /Bitcoin/.test(txt)
        : activeRoom === 'home'
          ? /Dollars in trading/.test(txt) && /BTC/.test(txt) && /Solana/.test(txt)
          : txt.length > 80;
    if (ready) cleanup();
  };
  const scheduleCheck = () => {
    if (closed || checkRaf) return;
    checkRaf = requestAnimationFrame(checkHandover);
  };
  const obs = new MutationObserver(scheduleCheck);
  const watchRoot = () => {
    const r = document.getElementById('root');
    if (r) obs.observe(r, { childList: true, subtree: true });
    else document.addEventListener('DOMContentLoaded', watchRoot, { once: true });
  };
  watchRoot();
  // Safety upper bound so the fast shell never outlives an error or unexpected route.
  setTimeout(cleanup, 12_000);

  const renderDock = () => {
    const tabs = ROOMS.map(
      ([id, label, d]) =>
        `<button type="button" data-fast-room="${id}" class="${activeRoom === id ? 'on' : ''}"><svg viewBox="0 0 18 18"><path d="${d}"/></svg><span>${label}</span></button>`,
    ).join('');
    dock.innerHTML = `<button type="button" class="f-search" data-fast-room="search">Search or say what to do</button><div class="f-tabs">${tabs}</div>`;
  };

  const tickerFor = (base: string): TickerVal | undefined => {
    if (!tickers) return undefined;
    return tickers[`${base}-USDC`] ?? tickers[`${base}-PERP`] ?? tickers[`${base}-USD`];
  };

  const renderBody = () => {
    if (closed) return;
    const header = `<div class="f-top"><img src="/brand/mark-small.svg" alt=""><span class="f-live"><i></i>Live</span></div>`;
    if (activeRoom === 'markets') {
      if (!tickers && !markets) {
        scroll.innerHTML = `${header}<div class="f-pane"><div class="f-ttl"><h2>Markets</h2><span>Most traded</span></div></div>`;
        return;
      }
      const seen = new Set<string>();
      const rows: { base: string; name: string; price: string; pct: { text: string; cls: string }; vol: number }[] = [];
      const addSym = (sym: string, t?: TickerVal, fallbackPrice?: string) => {
        const b = baseOf(sym);
        if (!b || b === 'USDC' || seen.has(b)) return;
        seen.add(b);
        rows.push({
          base: b,
          name: coinName(b),
          price: fmtPrice(t?.last ?? fallbackPrice),
          pct: fmtPct(t?.changePct),
          vol: Number(t?.quoteVolume ?? 0) || 0,
        });
      };
      // Ensure key liquid markets stand first (matching Most traded)
      for (const b of ['BTC', 'ETH', 'SOL', 'ZEC', 'XRP', 'BNB', 'DOGE', 'HYPE', 'SUI', 'LINK', 'ADA']) {
        const t = tickerFor(b);
        if (t) addSym(`${b}-USDC`, t);
      }
      if (markets) {
        for (const m of markets) {
          if (rows.length >= 24) break;
          const b = m.baseAsset ?? baseOf(m.symbol);
          addSym(m.symbol, tickerFor(b), m.mark?.known ? m.mark.value : undefined);
        }
      }
      if (tickers) {
        for (const [sym, t] of Object.entries(tickers)) {
          if (rows.length >= 24) break;
          addSym(sym, t);
        }
      }
      const htmlRows = rows
        .map(
          (r) =>
            `<div class="f-row"><div class="f-l"><b>${esc(r.name)}</b><small>${esc(r.base)}</small></div><div class="f-r"><b>${esc(r.price)}</b><small class="${r.pct.cls}">${esc(r.pct.text)}</small></div></div>`,
        )
        .join('');
      scroll.innerHTML = `${header}<div class="f-pane"><div class="f-ttl"><h2>Most traded</h2><span>24h</span></div>${htmlRows}</div>`;
      return;
    }

    // Home view: only render authoritative account figures once verifiedAccount === true
    if (!verifiedAccount || !summary) {
      scroll.innerHTML = `${header}<div class="f-hero"><small>Dollars in trading</small><h1>&nbsp;</h1></div>`;
      return;
    }
    const usdcBal = balances?.find((b) => b.asset === 'USDC');
    const heroVal = fmtUsd(summary.equity ?? usdcBal?.total);
    const acts = ['Add', 'Send', 'Withdraw', 'Buy'].map((w) => `<button type="button" data-fast-act="${w.toLowerCase()}">${w}</button>`).join('');
    const posRows = (positions ?? [])
      .map((p) => {
        const b = baseOf(p.symbol);
        const lev = p.leverageBps ? `${Math.round(p.leverageBps / 10000)}× ` : '';
        const side = p.side === 'short' ? 'Short' : 'Long';
        const px = fmtPrice(p.markPrice ?? tickerFor(b)?.last ?? p.entryPrice);
        const stopOrd = (openOrders ?? []).find((o) => o.symbol === p.symbol && (o.reduceOnly || o.trigger));
        const stopPx = stopOrd ? fmtPrice(stopOrd.trigger?.triggerPrice ?? stopOrd.trigger?.price ?? stopOrd.price) : '';
        const pnl = fmtUsd(p.unrealisedPnl, true);
        const cls = p.unrealisedPnl && p.unrealisedPnl.startsWith('-') ? 'dn' : 'up';
        return `<div class="f-row"><div class="f-l"><b>${esc(b)} ${esc(lev)}${side}</b><small>${esc(p.size)} · ${esc(px)}${stopPx ? ` · Stop ${esc(stopPx)}` : ''}</small></div><div class="f-r"><b>${esc(fmtUsd(p.margin))}</b><small class="${cls}">${esc(pnl)}</small></div></div>`;
      })
      .join('');
    const coinList: { base: string; name: string; sub: string; right: string; move: { text: string; cls: string } }[] = [];
    for (const b of balances ?? []) {
      if (b.asset === 'USDC') continue;
      if (!b.total || b.total === '0') continue;
      const t = tickerFor(b.asset);
      coinList.push({
        base: b.asset,
        name: coinName(b.asset),
        sub: `${b.total} ${b.asset}`,
        right: fmtPrice(t?.last),
        move: fmtPct(t?.changePct),
      });
    }
    // Always include BTC & Solana market watch lines when tickers arrived so above-the-fold prices stand immediately
    const featured = ['BTC', 'ETH', 'SOL'].filter((b) => !coinList.some((c) => c.base === b));
    for (const b of featured) {
      const t = tickerFor(b);
      if (t) coinList.push({ base: b, name: coinName(b), sub: b, right: fmtPrice(t.last), move: fmtPct(t.changePct) });
    }
    const ownRows = [
      `<div class="f-row"><div class="f-l"><b>Dollars in trading</b><small>USDC</small></div><div class="f-r"><b>${esc(heroVal)}</b><small>Available ${esc(fmtUsd(summary.free))}</small></div></div>`,
      ...coinList.map(
        (c) =>
          `<div class="f-row"><div class="f-l"><b>${esc(c.name)}</b><small>${esc(c.sub)}</small></div><div class="f-r"><b>${esc(c.right)}</b><small class="${c.move.cls}">${esc(c.move.text)}</small></div></div>`,
      ),
    ].join('');

    scroll.innerHTML =
      `${header}<div class="f-hero"><small>Dollars in trading</small><h1>${esc(heroVal)}</h1></div>` +
      `<div class="f-acts">${acts}</div>` +
      (posRows ? `<div class="f-pane"><div class="f-ttl"><h2>Open trades</h2><span>${positions?.length ?? 0}</span></div>${posRows}</div>` : '') +
      `<div class="f-pane"><div class="f-ttl"><h2>What you own</h2></div>${ownRows}</div>`;
  };

  // Interactive 0ms clicks inside fast shell: safe navigation switches immediately; trade/money buttons NEVER submit stale orders.
  root.addEventListener('click', (e) => {
    const target = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-fast-room],[data-fast-act]');
    if (!target) return;
    const room = target.dataset['fastRoom'];
    if (room === 'home' || room === 'markets' || room === 'money' || room === 'activity') {
      activeRoom = room;
      window.__ifcIntent = { room, at: performance.now() };
      window.__ifcFrame?.preloadRoom?.(room);
      window.__ifcFrame?.away?.(true);
      renderDock();
      renderBody();
      checkHandover();
    } else if (room === 'search') {
      window.__ifcIntent = { room: 'search', at: performance.now() };
      target.classList.add('lit');
    } else if (target.dataset['fastAct']) {
      // Visual ack only; full authoritative React sheet handles all money/trade actions after fresh hydration.
      target.classList.add('lit');
    }
  });

  renderDock();
  renderBody();
  mountEl();

  // Authoritative data fetch pipeline reusing in-flight auth.refresh without consuming takeEarlyAnswer().
  const fetchJson = async (url: string, token?: string): Promise<unknown> => {
    const headers: Record<string, string> = {};
    if (token) headers['authorization'] = `Bearer ${token}`;
    const res = await fetch(url, { credentials: 'include', headers });
    if (!res.ok) return null;
    return res.json();
  };

  const applyTogether = (resp: unknown, asks: string[], applyAccount: boolean) => {
    const list = (resp as { answers?: { status: number; body: unknown }[] } | null)?.answers;
    if (!Array.isArray(list)) return;
    for (let i = 0; i < asks.length; i++) {
      const ans = list[i];
      if (!ans || ans.status >= 400) continue;
      const ask = asks[i]!;
      const val = (ans.body as { value?: unknown } | null)?.value;
      if (ask.startsWith('/api/v1/venue/account-summary') && applyAccount) summary = (val ?? null) as SummaryVal | null;
      else if (ask.startsWith('/api/v1/venue/positions') && applyAccount) positions = Array.isArray(val) ? (val as PosVal[]) : [];
      else if (ask.startsWith('/api/v1/venue/balances') && applyAccount) balances = Array.isArray(val) ? (val as BalVal[]) : [];
      else if (ask.startsWith('/api/v1/venue/orders/open') && applyAccount) openOrders = unpackMarkets(val) as unknown as OrderVal[];
      else if (ask.startsWith('/api/v1/venue/tickers')) tickers = (val ?? null) as Record<string, TickerVal> | null;
      else if (ask.startsWith('/api/v1/venue/markets')) markets = unpackMarkets(val);
    }
  };

  void (async () => {
    try {
      const asked = (window as { __ifcAsked?: { answer?: Promise<Response> } }).__ifcAsked;
      const authRes = asked?.answer ? (await asked.answer).clone() : await fetch('/api/identity/trpc/auth.refresh', { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'include', body: '{}' });
      if (closed) return;
      if (!authRes.ok) {
        // Visitor: public markets only, never private data.
        const pubAsks = ['/api/v1/venue/markets', '/api/v1/venue/tickers'];
        const pub = await fetchJson(togetherUrl(pubAsks));
        if (closed) return;
        applyTogether(pub, pubAsks, false);
        renderBody();
        return;
      }
      const authBody = (await authRes.json()) as { result?: { data?: { userId?: string; accessToken?: string } } };
      const userId = authBody?.result?.data?.userId;
      const token = authBody?.result?.data?.accessToken;
      if (!userId || !token || closed) return;

      let remembered: string | null = null;
      try {
        remembered = localStorage.getItem(`intafaced.next.${userId}.fast-wallet`);
      } catch {}

      // Fire authoritative embeddedWallet.status AND markets/tickers (plus speculative account bundle if returning user) in parallel!
      const walletP = fetchJson('/api/protocol/trpc/embeddedWallet.status', token);
      if (remembered) {
        const allAsks = [
          `/api/v1/venue/account-summary?owner=${remembered}`,
          `/api/v1/venue/positions?owner=${remembered}`,
          `/api/v1/venue/balances?owner=${remembered}`,
          `/api/v1/venue/orders/open?owner=${remembered}`,
          '/api/v1/venue/tickers',
          '/api/v1/venue/markets',
        ];
        const [walletBody, togBody] = await Promise.all([walletP, fetchJson(togetherUrl(allAsks), token)]);
        if (closed) return;
        const confirmed = (walletBody as { result?: { data?: { wallet?: { address?: string } } } } | null)?.result?.data?.wallet?.address?.toLowerCase();
        applyTogether(togBody, allAsks, false);
        if (confirmed && confirmed === remembered.toLowerCase()) {
          applyTogether(togBody, allAsks, true);
          verifiedAccount = true;
          renderBody();
          return;
        }
        if (confirmed) {
          try {
            localStorage.setItem(`intafaced.next.${userId}.fast-wallet`, confirmed);
          } catch {}
          const accAsks = [
            `/api/v1/venue/account-summary?owner=${confirmed}`,
            `/api/v1/venue/positions?owner=${confirmed}`,
            `/api/v1/venue/balances?owner=${confirmed}`,
            `/api/v1/venue/orders/open?owner=${confirmed}`,
          ];
          const accBody = await fetchJson(togetherUrl(accAsks), token);
          if (closed) return;
          applyTogether(accBody, accAsks, true);
          verifiedAccount = true;
          renderBody();
        }
        return;
      }

      // Cold visit (no remembered wallet yet): markets/tickers in parallel with wallet status, then authoritative account reads.
      const pubAsks = ['/api/v1/venue/tickers', '/api/v1/venue/markets'];
      const pubP = fetchJson(togetherUrl(pubAsks), token).then((pub) => {
        if (closed) return;
        applyTogether(pub, pubAsks, false);
        if (activeRoom === 'markets') renderBody();
      });
      const walletBody = await walletP;
      if (closed) return;
      const confirmed = (walletBody as { result?: { data?: { wallet?: { address?: string } } } } | null)?.result?.data?.wallet?.address?.toLowerCase();
      if (!confirmed) {
        await pubP;
        return;
      }
      try {
        localStorage.setItem(`intafaced.next.${userId}.fast-wallet`, confirmed);
      } catch {}
      const accAsks = [
        `/api/v1/venue/account-summary?owner=${confirmed}`,
        `/api/v1/venue/positions?owner=${confirmed}`,
        `/api/v1/venue/balances?owner=${confirmed}`,
        `/api/v1/venue/orders/open?owner=${confirmed}`,
      ];
      const [accBody] = await Promise.all([fetchJson(togetherUrl(accAsks), token), pubP]);
      if (closed) return;
      applyTogether(accBody, accAsks, true);
      verifiedAccount = true;
      renderBody();
    } catch {
      // Fall back cleanly to full React app if anything fails.
    }
  })();
}
