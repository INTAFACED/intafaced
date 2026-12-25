// Shared browser-side diagnostics for both Linux stranger sessions and Real Windows Chrome replays.
// Measures overflow, Windows scrollbar collisions, clipped controls, wait/loading indicators,
// platform font fallbacks, TEST-mode honesty, cross-user data leaks, and key/secret leaks.
import { detectCrossUserData, detectLeaks } from './scrub.mjs';

/** Run comprehensive layout, clipping, scrollbar, wait, and safety diagnostics on a Playwright page. */
export async function inspectPage(page, { foreignIdentifiers = [], secretValues = [], inspectFonts = false } = {}) {
  const dom = await page.evaluate(() => {
    const d = document.documentElement;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const overflowPx = Math.max(0, Math.round(d.scrollWidth - vw));
    const pageScrollbarPx = Math.max(0, Math.round(vw - d.clientWidth));

    const labelOf = (el) => {
      const tag = el.tagName.toLowerCase();
      const aria = el.getAttribute('aria-label');
      const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 48);
      const cls =
        typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
      return aria ? `${tag}${cls}[${aria.slice(0, 36)}]` : text ? `${tag}${cls} "${text}"` : `${tag}${cls}`;
    };

    const scrollbarCollisions = [];
    const clippedControls = [];

    for (const el of document.querySelectorAll('body *')) {
      const rects = el.getClientRects();
      if (!rects.length) continue;
      const s = getComputedStyle(el);
      if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) continue;

      const vBar = el.offsetWidth - el.clientWidth - parseFloat(s.borderLeftWidth) - parseFloat(s.borderRightWidth);
      const hBar = el.offsetHeight - el.clientHeight - parseFloat(s.borderTopWidth) - parseFloat(s.borderBottomWidth);
      if (/auto|scroll/.test(s.overflowY) && vBar >= 10 && el.scrollWidth > el.clientWidth + 1) {
        scrollbarCollisions.push(`vbar(${Math.round(vBar)}px) caused x-overflow on ${labelOf(el)} (${el.scrollWidth}/${el.clientWidth})`);
      }
      if (/auto|scroll/.test(s.overflowX) && hBar >= 10) {
        scrollbarCollisions.push(`hbar(${Math.round(hBar)}px) on ${labelOf(el)} (${el.scrollWidth}/${el.clientWidth})`);
      }
    }

    const activeOverlay =
      document.querySelector('.palette.open') ||
      document.querySelector('.door') ||
      document.querySelector('.glass .stage.sheet') ||
      document.querySelector('[role="dialog"]');
    const interactiveSel = 'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"]';
    for (const el of document.querySelectorAll(interactiveSel)) {
      if (activeOverlay && !activeOverlay.contains(el)) continue;
      if (el.closest('[inert], [aria-hidden="true"]')) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      const s = getComputedStyle(el);
      if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) continue;
      // Only check controls currently intersecting the visible viewport (not scrolled completely offscreen)
      const inViewY = r.bottom > 2 && r.top < vh - 2;
      const inViewX = r.right > 2 && r.left < vw - 2;
      if (!inViewY || !inViewX) continue;

      // Check viewport edge clipping on critical horizontal bounds (left/right cut-off)
      if (r.right > vw + 2 || r.left < -2) {
        clippedControls.push(`viewport-x clip on ${labelOf(el)} (left=${Math.round(r.left)}, right=${Math.round(r.right)}, vw=${vw})`);
        continue;
      }

      // Check clipping by a NON-scrollable ancestor with overflow: hidden/clip
      let parent = el.parentElement;
      while (parent && parent !== document.body) {
        const ps = getComputedStyle(parent);
        const clipX = /hidden|clip/.test(ps.overflowX);
        const clipY = /hidden|clip/.test(ps.overflowY);
        const scrollY = /auto|scroll/.test(ps.overflowY) && parent.scrollHeight > parent.clientHeight + 4;
        const scrollX = /auto|scroll/.test(ps.overflowX) && parent.scrollWidth > parent.clientWidth + 4;
        if ((clipX && !scrollX) || (clipY && !scrollY)) {
          const pr = parent.getBoundingClientRect();
          if (pr.width > 0 && pr.height > 0) {
            const cutRight = clipX ? r.right - pr.right : 0;
            const cutLeft = clipX ? pr.left - r.left : 0;
            const cutBottom = clipY ? r.bottom - pr.bottom : 0;
            const cutTop = clipY ? pr.top - r.top : 0;
            const significant =
              (cutRight > 4 && cutRight < r.width - 3) ||
              (cutLeft > 4 && cutLeft < r.width - 3) ||
              (cutBottom > 4 && cutBottom < r.height - 3) ||
              (cutTop > 4 && cutTop < r.height - 3);
            if (significant) {
              clippedControls.push(
                `ancestor clip on ${labelOf(el)} by ${labelOf(parent)} (cut R:${Math.round(cutRight)} B:${Math.round(cutBottom)})`,
              );
              break;
            }
          }
        }
        parent = parent.parentElement;
      }
    }

    const bodyText = document.body?.innerText ?? '';
    const inputText = [...document.querySelectorAll('input, textarea')]
      .filter((el) => el.type !== 'password')
      .map((el) => el.value)
      .join(' ');
    const storageText = (() => {
      const parts = [];
      try {
        for (let i = 0; i < localStorage.length; i += 1) {
          const k = localStorage.key(i);
          if (k) parts.push(`${k}=${String(localStorage.getItem(k)).slice(0, 200)}`);
        }
      } catch {}
      try {
        for (let i = 0; i < sessionStorage.length; i += 1) {
          const k = sessionStorage.key(i);
          if (k) parts.push(`${k}=${String(sessionStorage.getItem(k)).slice(0, 200)}`);
        }
      } catch {}
      return parts.join('\n');
    })();

    const loadingSignals = [];
    const waitMatch = bodyText.match(
      /\b(?:Loading|Reading(?:\u2026|\.\.\.)|Waiting for|Still checking|Still reading|Reconnecting|Checking your account|Working(?:\u2026|\.\.\.))[^\n]{0,40}/gi,
    );
    if (waitMatch) loadingSignals.push(...waitMatch.slice(0, 5));
    const alerts = [...document.querySelectorAll('[role="alert"]')].map((el) => el.innerText.replace(/\s+/g, ' ').trim()).filter(Boolean);

    const moneyMode =
      document.querySelector('[data-money-mode]')?.getAttribute('data-money-mode') ??
      document.documentElement.getAttribute('data-money-mode') ??
      'unset';
    const visibleTestWord = /\bTEST\b/.test(bodyText);

    return {
      url: location.href,
      title: document.title,
      viewport: { width: vw, height: vh },
      dpr: window.devicePixelRatio,
      overflowPx,
      pageScrollbarPx,
      scrollbarCollisions: [...new Set(scrollbarCollisions)].slice(0, 12),
      clippedControls: [...new Set(clippedControls)].slice(0, 12),
      loadingSignals,
      alerts,
      moneyMode,
      visibleTestWord,
      bodyText: bodyText.slice(0, 20000),
      inputText: inputText.slice(0, 4000),
      storageText: storageText.slice(0, 8000),
    };
  });

  let fontFallbacks = [];
  if (inspectFonts) {
    try {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('DOM.enable');
      await cdp.send('CSS.enable');
      const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
      const { nodeIds } = await cdp.send('DOM.querySelectorAll', {
        nodeId: root.nodeId,
        selector: 'h1,h2,h3,button,kbd,td,th,p,label,input,span,strong,b',
      });
      const seen = new Map();
      for (const nodeId of nodeIds.slice(0, 300)) {
        const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId }).catch(() => ({ fonts: [] }));
        for (const f of fonts) {
          if (!f.isCustomFont && /Times|Serif|MS Gothic|SimSun|Courier New/i.test(f.familyName)) {
            seen.set(f.familyName, (seen.get(f.familyName) ?? 0) + 1);
          }
        }
      }
      fontFallbacks = [...seen.entries()].map(([family, count]) => `${family} (${count} nodes)`);
      await cdp.detach().catch(() => {});
    } catch {}
  }

  const combinedText = `${dom.bodyText}\n${dom.inputText}\n${dom.storageText}`;
  const foreignMatches = detectCrossUserData(combinedText, foreignIdentifiers);
  // Check visible DOM + non-password inputs for leaked secrets (never scan browser-local trade session key storage for private_key_hex)
  const visibleLeaks = detectLeaks(`${dom.bodyText}\n${dom.inputText}`, secretValues).filter((l) => l.kind !== 'walker_invite_token');
  const storageLeaks = detectLeaks(dom.storageText, secretValues).filter(
    (l) => l.kind !== 'private_key_hex' && l.kind !== 'walker_invite_token',
  );
  const leaks = [...visibleLeaks, ...storageLeaks];

  return {
    url: dom.url,
    title: dom.title,
    viewport: dom.viewport,
    dpr: dom.dpr,
    overflowPx: dom.overflowPx,
    pageScrollbarPx: dom.pageScrollbarPx,
    scrollbarCollisions: dom.scrollbarCollisions,
    clippedControls: dom.clippedControls,
    fontFallbacks,
    loadingSignals: dom.loadingSignals,
    alerts: dom.alerts,
    moneyMode: dom.moneyMode,
    visibleTestWord: dom.visibleTestWord,
    foreignMatches,
    leaks,
    bodyTextSnippet: dom.bodyText.slice(0, 1000),
  };
}
