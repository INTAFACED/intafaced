/** What the pictures are drawn with. All of it comes in this one file, so that nothing on the way around waits for the line. */
import type { Shown } from '../../base/phone-around.ts';

const SIGNS = {
  back: 'M14.5 5.5 8 12l6.5 6.5',
  search: 'M16.5 10.25a6.75 6.75 0 1 1-13.5 0 6.75 6.75 0 0 1 13.5 0Zm-2 4.8 6 6',
  close: 'm6 6 12 12M6 18 18 6',
  pause: 'M8.5 6v12m7-12v12',
  play: 'M7.5 5.6v12.8L18.500 12z',
  again: 'M3.750 9C5.350 4.100 10 2 14.500 3.600a8.650 8.650 0 1 1-10.700 11M3.600 4v5.300h5.300',
  drag: 'm7 9.500 5-5 5 5M7 14.500l5 5 5-5',
};
export const sign = (is: keyof typeof SIGNS, size = 18): string =>
  `<svg class="pa-sign ${is}" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><path d="${SIGNS[is]}"/></svg>`;

/** The coins' own signs (`packages/ui/assets/coins`), in the one tone that the phone gives them. */
const round = (r: string, inside: string): string => `<circle cx="16" cy="16" r="${r}"/>${inside}`,
  bar = `${round('15.5', '')}<path class="b" d="M8.500 21l2.300-6.500h10.400L23.500 21z"/><path class="c" d="M10.800 14.500l1.800-3.500h6.800l1.800 3.500z"/>`;
const FACES: Readonly<Record<string, readonly [box: number, inside: string]>> = {
  BTC: [
    24,
    '<path class="b" d="M18.763 10.236c.279-1.895-1.155-2.905-3.131-3.591l.64-2.553-1.56-.389-.623 2.49-1.245-.297.631-2.508L11.914 3l-.64 2.562-.993-.234v-.009l-2.156-.542-.415 1.67s1.155.27 1.137.28c.631.162.74.577.722.902l-.722 2.923.162.054-.171-.036-1.02 4.087c-.072.19-.271.479-.712.361.018.027-1.128-.27-1.128-.27l-.776 1.777 2.03.505 1.11.29-.65 2.589 1.56.388.633-2.563 1.254.325-.64 2.553L12.059 21l.64-2.59c2.662.505 4.665.308 5.505-2.102.676-1.94-.037-3.05-1.435-3.79 1.02-.225 1.786-.902 1.985-2.282zm-3.564 4.999c-.479 1.94-3.745.884-4.8.631l.857-3.437c1.055.27 4.448.784 3.943 2.796zm.478-5.026c-.433 1.76-3.158.866-4.033.65l.775-3.113c.885.217 3.718.632 3.258 2.463z"/>',
  ],
  ETH: [
    32,
    '<path class="b" d="M16 4v8.870l7.497 3.350z"/><path class="a" d="M16 4L8.500 16.220 16 12.870z"/><path class="b" d="M16 21.968v6.027L23.500 17.616z"/><path class="a" d="M16 27.995v-6.028L8.500 17.616z"/><path class="c" d="M16 20.573l7.497-4.353L16 12.872z"/><path class="b" d="M8.500 16.220L16 20.573v-7.701z"/>',
  ],
  TSLA: [
    32,
    `${round('16', '')}<path class="a" transform="translate(6.500 6.500) scale(.7917)" d="M12 5.362l2.475-3.026s4.245.09 8.471 2.054c-1.082 1.636-3.231 2.438-3.231 2.438-.146-1.439-1.154-1.790-4.354-1.790L12 24 8.619 5.034c-3.180 0-4.188.354-4.335 1.792 0 0-2.146-.795-3.229-2.430C5.280 2.431 9.525 2.340 9.525 2.340L12 5.362zm0-3.899c3.415-.030 7.326.528 11.328 2.280.535-.968.672-1.395.672-1.395C19.625.612 15.528.015 12 0 8.472.015 4.375.610 0 2.349c0 0 .195.525.672 1.396C4.674 1.989 8.585 1.435 12 1.460z"/>`,
  ],
  NVDA: [
    32,
    `<circle class="c" cx="16" cy="16" r="16"/><path class="a" transform="translate(5 5) scale(.9167)" d="M8.948 8.798v-1.430a6.700 6.700 0 0 1 .424-.018c3.922-.124 6.493 3.374 6.493 3.374s-2.774 3.851-5.750 3.851c-.398 0-.787-.062-1.158-.185v-4.346c1.528.185 1.837.857 2.747 2.385l2.040-1.714s-1.492-1.952-4-1.952a6.016 6.016 0 0 0-.796.035m0-4.735v2.138l.424-.027c5.450-.185 9.010 4.470 9.010 4.470s-4.080 4.964-8.330 4.964c-.370 0-.733-.035-1.095-.097v1.325c.3.035.610.062.910.062 3.957 0 6.820-2.023 9.593-4.408.459.371 2.340 1.263 2.730 1.652-2.633 2.208-8.772 3.984-12.253 3.984-.335 0-.653-.018-.971-.053v1.864H24V4.063zm0 10.326v1.131c-3.657-.654-4.673-4.460-4.673-4.460s1.758-1.944 4.673-2.262v1.237H8.940c-1.528-.186-2.730 1.245-2.730 1.245s.680 2.412 2.739 3.110M2.456 10.900s2.164-3.197 6.500-3.533V6.201C4.153 6.590 0 10.653 0 10.653s2.350 6.802 8.948 7.420v-1.237c-4.840-.6-6.492-5.936-6.492-5.936z"/>`,
  ],
  GOLD: [32, bar],
  CL: [
    32,
    `${round('15.5', '')}<path class="c" stroke-width="1.200" d="M16 7.500s-6 7.300-6 11.300a6 5.700 0 0 0 12 0c0-4-6-11.300-6-11.300z"/><path class="l" d="M13.500 18.600c0 1.500 1.100 2.700 2.500 2.900"/>`,
  ],
  SOL: [32, '<path class="b" d="M9.500 7.500h16l-3.700 4H5.800zM5.800 14h16l3.700 4h-16zM9.500 20.500h16l-3.700 4H5.800z"/>'],
};
export function face(id: string): string {
  const [box, inside] = FACES[id]!;
  return `<svg class="pa-face ${id}" viewBox="0 0 ${box} ${box}" aria-hidden="true">${inside}</svg>`;
}

/** A line through these heights, `w` wide. */
export const way = (ys: readonly number[], w: number): string =>
  ys.map((y, i) => `${i ? 'L' : 'M'}${+((i / (ys.length - 1)) * w).toFixed(2)} ${y}`).join('');
let ids = 0;
/** How a price went: where it began as a dashed line, its way, and a dot where it is. Heights from 0 (the top) to `high`. */
export function line(ys: readonly number[], up: boolean, high = 16): string {
  const d = way(ys, 100),
    id = `pa-way-${++ids}`,
    last = ys.at(-1)!;
  return `<span class="pa-way ${up ? 'up' : 'down'}" aria-hidden="true"><svg viewBox="0 0 100 ${high}" preserveAspectRatio="none"><linearGradient id="${id}" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".2"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient><path class="from" d="M0 ${ys[0]}H100"/><path fill="url(#${id})" d="${d}V${high}H0z"/><path class="way" d="${d}"/></svg><i style="top:${((last / high) * 100).toFixed(1)}%"></i></span>`;
}
/** Names come from the market, so nothing in them may be read as anything but letters. */
export const plain = (words: string): string =>
  words.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
/** The app's own picture of a market, and its letters until that is there. */
export const picture = ([url, letters]: Shown['face']): string =>
  `<span class="pa-face own"><i>${plain(url ? letters.slice(0, 1) : letters)}</i>${url ? `<img src="${plain(url)}" alt="" draggable="false">` : ''}</span>`;
/** One line of a list of markets. */
export const row = (m: Shown): string =>
  `<div class="pa-row" data-id="${plain(m.id)}">${picture(m.face)}<div><b>${plain(m.name)}</b><small>${plain(m.sub[0])}${m.sub[1] ? `, <em>${plain(m.sub[1])}</em>` : ''}</small></div><span class="mid">${m.way ? line(m.way, m.up) : ''}</span><div class="end"><b>${m.price}</b><small class="${m.up ? 'up' : 'down'}">${m.move}</small></div></div>`;
export const tile = (m: Shown): string =>
  `<div class="tile" data-id="${plain(m.id)}"><p>${picture(m.face)}<b>${plain(m.name)}</b></p><span class="mid">${m.way ? line(m.way, m.up) : ''}</span><p class="foot end"><b>${m.price}</b><small class="${m.up ? 'up' : 'down'}">${m.move}</small></p></div>`;

/** The mark, drawn here so that it stands there from the first moment, also on a slow line (`brand/mark-small.svg`). */
export const MARK =
  '<svg class="mark" viewBox="0 0 1000 1000" aria-hidden="true"><path fill="#F4F5F8" d="M142.9 166.4 L433.4 70.5 L523.4 170.4 L588 301.6 L382.6 251.3 L238.1 206.5 L369.5 231.3 L448.6 198.1 L143.4 166.6Z M483.4 11.6 L756.7 149.2 L749.6 283.5 L702.5 421.9 L592.9 241.2 L522.3 107.3 L597.7 217.7 L677.1 250.2 L483.6 12.1Z M833.6 142.9 L929.5 433.4 L829.6 523.4 L698.4 588 L748.7 382.6 L793.5 238.1 L768.7 369.5 L801.9 448.6 L833.4 143.4Z M988.4 483.4 L850.8 756.7 L716.5 749.6 L578.1 702.5 L758.8 592.9 L892.7 522.3 L782.3 597.7 L749.8 677.1 L987.9 483.6Z M857.1 833.6 L566.6 929.5 L476.6 829.6 L412 698.4 L617.4 748.7 L761.9 793.5 L630.5 768.7 L551.4 801.9 L856.6 833.4Z M516.6 988.4 L243.3 850.8 L250.4 716.5 L297.5 578.1 L407.1 758.8 L477.7 892.7 L402.3 782.3 L322.9 749.8 L516.4 987.9Z M166.4 857.1 L70.5 566.6 L170.4 476.6 L301.6 412 L251.3 617.4 L206.5 761.9 L231.3 630.5 L198.1 551.4 L166.6 856.6Z M11.6 516.6 L149.2 243.3 L283.5 250.4 L421.9 297.5 L241.2 407.1 L107.3 477.7 L217.7 402.3 L250.2 322.9 L12.1 516.4Z"/></svg>';
