/**
 * LAYOUT FIT: every control on a phone's screen whole and clear of every other, read in the browser at the window's own
 * size, before look-gate.mjs stretches the window to the whole page (RC1, project-state#4687: "phone-layout-clip", 99 past
 * defects, each found after merge). Moved from project-state's desk-parity scorer (design/new-look/desk-parity/
 * parity.pw.mjs readPhone), where it caught intafaced#14753 on the desk, so every room a pull request reaches is judged by
 * it on the phone:
 *   cut      a control past the window's side, outside a strip a person scrolls across, or past the edge of a box that
 *            hides its overflow and that nobody can scroll to it (intafaced#12302: Close below the Positions panel's edge);
 *   overlap  the parts of two controls that show (each cut to the boxes that clip it) share more than 2 px both ways,
 *            neither drawn wholly within the other (a panel's drag handle behind its header's keys); a bar fixed over
 *            content counts only on the desk (`desk`), which fits its window, so what sits under its bars at rest stays
 *            there (intafaced#14753: Scanner headlines under the phone's dock); a page that scrolls brings it out.
 * A control is a button, link, field or a role that takes a press; one 4 px or smaller, hidden, transparent or clipped
 * to nothing is not drawn. `skip` leaves out controls inside it. It runs in the page (page.evaluate).
 */
export function readFit({ roots = ['body'], skip = null, desk = false } = {}) {
  const CTRL =
    'button,a[href],input:not([type=hidden]),select,textarea,[role=button],[role=tab],[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox],[role=option],[role=switch],[role=checkbox],[role=radio],[role=slider],[role=combobox]';
  const hiddenClip = (e) => {
    for (let a = e; a; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (/^inset\((50|100)%\)$/.test(cs.clipPath) || cs.clip === 'rect(0px, 0px, 0px, 0px)') return true;
    }
    return false;
  };
  const drawnBox = (e) => {
    const r = e.getBoundingClientRect();
    const s = getComputedStyle(e);
    return r.width >= 4 && r.height >= 4 && s.visibility !== 'hidden' && s.opacity !== '0' && !hiddenClip(e);
  };
  const drawn = (e) => (drawnBox(e) ? e : e.closest('label') && drawnBox(e.closest('label')) ? e.closest('label') : null);
  const nameOf = (e) =>
    e.dataset?.testid ||
    e.getAttribute('aria-label') ||
    e.innerText?.trim().replace(/\s+/g, ' ').slice(0, 30) ||
    e.getAttribute('title') ||
    e.tagName.toLowerCase();
  const els = [];
  for (const root of roots.flatMap((r) => [...document.querySelectorAll(r)])) {
    for (const f of [...(root.matches(CTRL) ? [root] : []), ...root.querySelectorAll(CTRL)]) {
      const e = drawn(f);
      if (!e || (skip && e.closest(skip)) || els.includes(e)) continue;
      els.push(e);
    }
  }
  const doc = document.scrollingElement ?? document.documentElement;
  const strip = (e) => {
    for (let a = e.parentElement; a && a !== doc && a !== document.body; a = a.parentElement) {
      const ox = getComputedStyle(a).overflowX;
      if (/auto|scroll/.test(ox) && a.scrollWidth > a.clientWidth + 1) return a;
    }
    return null;
  };
  const clipper = (e) => {
    const r = e.getBoundingClientRect();
    for (let a = e.parentElement; a && a !== doc && a !== document.body; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (/hidden|clip/.test(cs.overflowX) || /hidden|clip/.test(cs.overflowY)) {
        const b = a.getBoundingClientRect();
        if (r.left < b.left - 1 || r.right > b.right + 1 || r.top < b.top - 1 || r.bottom > b.bottom + 1) {
          // A box a person scrolls (a dialog's list), this one or one inside it holding the control, brings it in: not cut off.
          let scrolls = false;
          for (let c = e.parentElement; c && !scrolls; c = c === a ? null : c.parentElement) {
            const cc = getComputedStyle(c);
            scrolls =
              (/auto|scroll/.test(cc.overflowY) && c.scrollHeight > c.clientHeight + 1) ||
              (/auto|scroll/.test(cc.overflowX) && c.scrollWidth > c.clientWidth + 1);
          }
          if (scrolls) continue;
          return a;
        }
      }
    }
    return null;
  };
  // Read where the screen was drawn: a box that hides its overflow can still be moved by a script, never by a person.
  const cut = [];
  for (const e of els) {
    const r = e.getBoundingClientRect();
    if ((r.left < -1 || r.right > innerWidth + 1) && !strip(e))
      cut.push(`${nameOf(e)} (${Math.round(r.left)} to ${Math.round(r.right)} across)`);
    else if (clipper(e)) cut.push(`${nameOf(e)} (past its box's edge)`);
  }
  // Over another: the parts of two controls that show (each cut to the boxes that clip it) share more than 2 px both ways.
  const shownPart = (e) => {
    const r = e.getBoundingClientRect();
    let [l, t, rt, b] = [r.left, r.top, r.right, r.bottom];
    for (let a = e.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
      const q = a.getBoundingClientRect();
      [l, t, rt, b] = [Math.max(l, q.left), Math.max(t, q.top), Math.min(rt, q.right), Math.min(b, q.bottom)];
    }
    return { left: l, top: t, right: rt, bottom: b };
  };
  const layer = (e) => {
    for (let a = e; a; a = a.parentElement) if (/fixed|sticky/.test(getComputedStyle(a).position)) return a;
    return null;
  };
  const within = (p, q) => p.left >= q.left - 1 && p.right <= q.right + 1 && p.top >= q.top - 1 && p.bottom <= q.bottom + 1;
  const overlap = [];
  const boxes = els.map((e) => [e, shownPart(e)]);
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const [a, ra] = boxes[i];
      const [b, rb] = boxes[j];
      if (a.contains(b) || b.contains(a)) continue;
      // A bar fixed over a page that scrolls under it: the page brings what is under it out, except on the desk, which fits its window, so
      // what lies under its bars at rest stays there (#14753).
      if (!desk && layer(a) !== layer(b)) continue;
      // One drawn wholly within the other is layered on purpose: a panel's drag handle behind its own header's keys.
      if (within(ra, rb) || within(rb, ra)) continue;
      const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
      const h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
      if (w > 2 && h > 2) overlap.push(`${nameOf(a)} and ${nameOf(b)}`);
    }
  }
  return { controls: els.length, cut, overlap };
}
