import { Contents, OnlyOn, type ContentsGroup } from '@intafaced/ui/app';
import { betaDropsLink } from '../../app/beta-links';
import { useSession } from '../session';
import { developersCopy } from './developers-copy';
import { homeCopy } from './developers-home-copy';
import { SECTIONS, type Audience } from './developers-model';
import { botPolicyView, readBotPolicy } from './developers-values';
import { sectionKey } from './section-words';
import { useRead } from './use-read';

export const ALL_SECTIONS = '/developers?at=sections';

export function useBotPolicyUnset(): boolean {
  const { api } = useSession();
  const { read } = useRead((signal) => readBotPolicy(api, signal), [api]);
  return botPolicyView(read).kind === 'unset';
}

export function DevelopersRail({ at }: { at?: string }) {
  const { t } = developersCopy.useCopy();
  const { t: home } = homeCopy.useCopy();
  const botPolicyUnset = useBotPolicyUnset();
  const here = at ?? 'quickstart';
  const link = (id: string, label: string, href: string) => ({ href, label, current: id === here });
  const pages = (...audiences: Audience[]) =>
    SECTIONS.filter((section) => section.page && section.id !== 'quickstart' && audiences.includes(section.audience)).map((section) => ({
      ...link(section.id, t(sectionKey(section.id)), `/developers/${section.id}`),
      ...(section.id === 'bot-policy' && botPolicyUnset ? { note: home('notPublished') } : {}),
    }));
  const groups: ContentsGroup[] = [
    {
      title: home('groupStart'),
      items: [
        link('quickstart', t('section_quickstart'), '/developers/quickstart'),
        link('keys', home('keysTitle'), '/uc/safe/api-keys'),
        link('hosts', t('hostsTitle'), '/developers/hosts'),
      ],
    },
    { title: t('audience_exchange'), items: pages('exchange') },
    {
      title: home('groupInstitutional'),
      items: [...pages('institutional'), link('apps', t('section_apps'), '/developers/apps')],
    },
    {
      title: t('audience_practice'),
      items: [...pages('practice'), link('downloads', home('downloadsTitle'), '/developers/downloads')],
    },
  ].map((group) => ({ ...group, items: group.items.filter((item) => !betaDropsLink(item.href)) }));
  const names = SECTIONS.filter((section) => section.waitsFor)
    .map((section) => t(sectionKey(section.id)))
    .join(', ');
  return (
    <OnlyOn on="desktop">
      <div>
        <Contents rail label={home('contents')} groups={groups} foot={<a href={ALL_SECTIONS}>{home('waiting', { names })}</a>} />
      </div>
    </OnlyOn>
  );
}
