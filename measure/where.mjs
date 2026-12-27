// Which room a walk is in: the desk, Home or the phone (ways-<room>-<what>).
export const ROOMS = {
  desk: { how: { viewport: { width: 1536, height: 730 }, deviceScaleFactor: 1.25, hasTouch: true }, url: '/trade/futures', note: 'last', real: '#root .summit', stands: '.box', free: { x: 700, y: 690 }, close: '#root .box[data-box^=positions] button', order: '#root .orderAction button.cta, #root .ticket button.cta' },
  home: { how: { viewport: { width: 1536, height: 730 }, deviceScaleFactor: 1.25, hasTouch: true }, url: '/home', note: 'home', real: '#root .glass', stands: '.home', free: { x: 700, y: 690 }, close: '#root .home button', order: '#root .home .own button, #root .home button' },
  phone: { how: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }, url: '/home', note: 'home', real: '#root .ph', stands: '.home', free: { x: 200, y: 600 }, close: '#root .home button', order: '#root .home button' },
  narrow: { how: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1.25, hasTouch: true }, url: '/home', note: 'home', real: '#root .ph', stands: '.home', free: { x: 200, y: 600 }, close: '#root .home button', order: '#root .home button' },
};
const said = /^(home|phone|narrow)-(.*)$/.exec(process.argv[3] ?? '');
export const room = said?.[1] ?? 'desk', only = said ? said[2] : process.argv[3], is = ROOMS[room];
export const NOTE = `.${is.note}-picture`;
export const ready = (p) => p.waitForFunction((desk) => desk ? window.__m?.at.candles && window.__m.at.money : /\$[\d,]+\.\d\d/.test(document.querySelector('#root .home')?.textContent ?? ''), room === 'desk', { timeout: 90000, polling: 200 });
