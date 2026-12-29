/**
 * The cards of Home and of the phone where no chip has drawn their glass: in the picture of somebody's last visit (`ui/columns/last-home.ts`), and on the real
 * page that comes out from behind it, until its glass is drawn.
 */
const CARD = 'background: rgb(var(--g1)); box-shadow: inset 0 1px rgba(var(--t1), .19), inset 0 0 0 1px rgba(var(--t1), .06);';
// Named twice, a page of the phone goes before its own rules for one without glass.
export const FLAT = `.glass, .ph .page.page { background: rgb(var(--g0)); } .glass .pane, .ph .page.page .pane { ${CARD} }`;
