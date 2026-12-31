import { newYorkTime, utcDay, wallClock } from './shared.ts';
// NYSE core sessions, including scheduled half days. Calendar source:
// https://www.nyse.com/trade/hours-calendars (2026–28). No guessed holidays beyond it.
const shut = new Set(
  (
    '2026-01-01 2026-01-19 2026-02-16 2026-04-03 2026-05-25 2026-06-19 2026-07-03 2026-09-07 2026-11-26 2026-12-25 ' +
    '2027-01-01 2027-01-18 2027-02-15 2027-03-26 2027-05-31 2027-06-18 2027-07-05 2027-09-06 2027-11-25 2027-12-24 ' +
    '2028-01-17 2028-02-21 2028-04-14 2028-05-29 2028-06-19 2028-07-04 2028-09-04 2028-11-23 2028-12-25'
  ).split(' '),
);
const early = new Set(['2026-11-27', '2026-12-24', '2027-11-26', '2028-07-03', '2028-11-24']);
const hour = 3600000;
export const nyTime = (time: number) => newYorkTime(time);
function sessions(now: number) {
  let close = 0,
    before = 0,
    next = 0,
    open = false;
  const utc = Math.floor(now / (hour * 24)) * 24 * hour;
  for (let d = -7; d <= 7; d++) {
    const day = utc + d * 24 * hour,
      date = new Date(day),
      id = utcDay(date);
    if (id < '2026-01-01' || id > '2028-12-31' || !date.getUTCDay() || date.getUTCDay() === 6 || shut.has(id)) continue;
    const start = day + (17 - wallClock(day + 17 * hour, 'America/New_York').hour) * hour;
    const from = start + 9.5 * hour,
      to = start + (early.has(id) ? 13 : 16) * hour;
    if (now >= to) [before, close] = [close, to];
    if (now < from && !next) next = from;
    if (now >= from && now < to) open = true;
  }
  /** `before`: the close before the last one. 0: not in this calendar. */
  return { close, before, next, open, label: close ? 'vs ' + nyTime(close) : 'NY close' };
}
let saved: ReturnType<typeof sessions> | undefined,
  minute = 0;
export function newYork(now = Date.now()) {
  const at = Math.floor(now / 60000);
  if (!saved || at !== minute) {
    minute = at;
    saved = sessions(now);
  }
  return saved;
}

// Demo instruments with a US listing. The feed does not supply a home venue.
// Avoid presenting New York hours as the local session of a foreign security.
export const usListed = new Set(
  'AAOI AAPL ACN AMAT AMD AMZN APP ARM ASML AVGO BABA BB BE BIRD BMNR BX CIEN CIFR COHR COIN COST CRCL CRDO CRWD CRWV CVX DELL DKNG EBAY EWJ EWT EWY EWZ GDX GEV GLW GME GOOGL GPRO HIMS HOOD IBM ICE IGV INTC IONQ IREN KORU KRE KSTR LITE LLY LRCX MAGS MELI META MRNA MRVL MSFT MSTR MU MUU NBIS NET NFLX NOK NOW NU NVDA NVDL ORCL PANW PLTR QCOM RBLX RDDT RIVN RKLB RTX SMCI SMH SNAP SNDK SNOW SOFI SOXL SOXS STRC STX TER TLT TQQQ TSLA TSM TTWO TWST U UMC URNM USAR VST VXX WDC WULF XBI XLE ZM'.split(
    ' ',
  ),
);
