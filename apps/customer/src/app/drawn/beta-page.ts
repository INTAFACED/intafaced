import { betaDropsLink } from '../beta-links';

const DROPPED = 'data-beta-dropped';
const drawnByReact = (node: Element) => Object.keys(node).some((key) => key.startsWith('__reactProps$'));

export function betaPage(host: HTMLElement): HTMLElement {
  const page = host.cloneNode(true) as HTMLElement;
  const copies = [...page.querySelectorAll('a')];
  [...host.querySelectorAll('a')].forEach((link, i) => {
    const href = link.getAttribute('href');
    if (!betaDropsLink(href) || !drawnByReact(link)) return;
    const marker = document.createElement('i');
    marker.setAttribute(DROPPED, href!);
    copies[i]!.replaceWith(marker);
  });
  return page;
}

export function looseWords(html: string): string[] {
  const page = new DOMParser().parseFromString(html, 'text/html');
  return [...page.querySelectorAll(`[${DROPPED}]`)].flatMap((marker) => {
    const words = [...(marker.parentElement?.childNodes ?? [])]
      .filter((node) => node.nodeType === 3)
      .map((node) => node.textContent ?? '')
      .join('')
      .trim();
    return words ? [`${marker.getAttribute(DROPPED)}: ${words}`] : [];
  });
}

export function emptyShells(html: string): string[] {
  const page = new DOMParser().parseFromString(html, 'text/html');
  return [...page.querySelectorAll(`[${DROPPED}]`)].flatMap((marker) => {
    const holder = marker.parentElement;
    if (!holder || holder === page.body) return [];
    const others = [...holder.childNodes].filter((node) => node !== marker && (node.nodeType === 1 || (node.textContent ?? '').trim()));
    return others.length === 0 ? [`${marker.getAttribute(DROPPED)}: empty ${holder.tagName.toLowerCase()}`] : [];
  });
}
