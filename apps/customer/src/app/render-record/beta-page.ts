import { betaDropsLink } from '../beta-links';

const drawnByReact = (node: Element) => Object.keys(node).some((key) => key.startsWith('__reactProps$'));

export function betaPage(host: HTMLElement): HTMLElement {
  const page = host.cloneNode(true) as HTMLElement;
  const copies = [...page.querySelectorAll('a')];
  [...host.querySelectorAll('a')].forEach((link, i) => {
    const href = link.getAttribute('href');
    if (!betaDropsLink(href) || !drawnByReact(link)) return;
    const marker = document.createElement('i');
    marker.setAttribute('data-beta-dropped', href!);
    copies[i]!.replaceWith(marker);
  });
  return page;
}
