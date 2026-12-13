import { SECTIONS } from './developers-model';
import { REST_REFERENCE, STREAM_REFERENCE, routeLine, streamName } from './developers-reference';

export type DocsMatch = { href: string; title: string };

const REFERENCE_TEXT = [...REST_REFERENCE.flatMap((route) => [routeLine(route), route.name]), ...STREAM_REFERENCE.map(streamName)]
  .join(' ')
  .toLocaleLowerCase();

export function createDocsSearch(sectionTitle: (id: string) => string, hostsTitle: string): (query: string) => DocsMatch[] {
  const index = [
    ...SECTIONS.map((section) => ({
      href: `/developers/${section.id}`,
      title: sectionTitle(section.id),
      text: `${sectionTitle(section.id)} ${section.id} ${section.id === 'reference' ? REFERENCE_TEXT : ''}`.toLocaleLowerCase(),
    })),
    { href: '/developers/hosts', title: hostsTitle, text: `${hostsTitle} hosts`.toLocaleLowerCase() },
  ];
  return (query) => {
    const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
    return words.length
      ? index.filter((page) => words.every((word) => page.text.includes(word))).map(({ href, title }) => ({ href, title }))
      : [];
  };
}
