// Text drawn over other text, measured in the page (rooms-fit.pw.mjs, the perp desk's perps-fit.pw.mjs).

/**
 * Text a person sees drawn over other text: pairs of visible text boxes, neither inside the other, that cross by more
 * than a fifth of the smaller one. "Visible" is what the browser paints: `checkVisibility` leaves out the body of a
 * closed `<details>` and anything hidden, and each box is cut to its scrolling or clipping ancestors, so text scrolled out
 * of a table is not counted. A fixed or sticky bar drawn over the page is layering, not an overlap, so it is measured
 * only against text in the same bar. `root` names the part measured (a selector), the room's main landmark unless given.
 * Run in the page: `page.evaluate(overlapsInPage)` or `page.evaluate(overlapsInPage, selector)`.
 */
export function overlapsInPage(root = 'main') {
  const layer = (el) => {
    for (let a = el; a; a = a.parentElement) {
      const p = getComputedStyle(a).position;
      if (p === 'fixed' || p === 'sticky') return a;
    }
    return null;
  };
  const shown = (el) => {
    let r = el.getBoundingClientRect();
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      const c = getComputedStyle(a);
      if (c.overflowX === 'visible' && c.overflowY === 'visible') continue;
      const b = a.getBoundingClientRect();
      const left = Math.max(r.left, b.left),
        top = Math.max(r.top, b.top),
        right = Math.min(r.right, b.right),
        bottom = Math.min(r.bottom, b.bottom);
      if (right - left < 1 || bottom - top < 1) return null;
      r = { left, top, right, bottom, width: right - left, height: bottom - top };
    }
    return r.width >= 1 && r.height >= 1 ? r : null;
  };
  const texts = [];
  for (const el of document.querySelectorAll(`${root} *`)) {
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, contentVisibilityAuto: true })) continue;
    const r = shown(el);
    if (r) texts.push({ el, r, layer: layer(el) });
  }
  const name = (el) =>
    `${el.tagName.toLowerCase()}${typeof el.className === 'string' && el.className.trim() ? `.${el.className.trim().split(/\s+/)[0]}` : ''}`;
  const at = (r) => `@${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}`;
  // Each box's ancestors up to the room, with their width and wrapping, so a failure says which one holds it wide.
  const chain = (el) => {
    const out = [];
    for (let a = el; a && a.tagName !== 'MAIN' && out.length < 8; a = a.parentElement) {
      const c = getComputedStyle(a);
      out.push(`${name(a)} w${Math.round(a.getBoundingClientRect().width)} ${c.display} ws:${c.whiteSpace}`);
    }
    return out.join(' < ');
  };
  const found = [];
  for (let i = 0; i < texts.length; i++) {
    for (let j = i + 1; j < texts.length; j++) {
      const [a, b] = [texts[i], texts[j]];
      if (a.layer !== b.layer || a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (w > 2 && h > 2 && w * h > 0.2 * Math.min(a.r.width * a.r.height, b.r.width * b.r.height))
        found.push(
          `${name(a.el)} "${a.el.textContent.trim().slice(0, 30)}" ${at(a.r)} × ${name(b.el)} "${b.el.textContent.trim().slice(0, 30)}" ${at(b.r)} [${chain(a.el)}]`,
        );
    }
  }
  return found;
}
