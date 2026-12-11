import { Segmented } from '@intafaced/ui/lit';
import { SectionTabs, Tabs } from '@intafaced/ui/lit/templates';
import { navigate } from '../../app/location';
import { t as copyText } from './copy';
import { academyTabHref, academyTabs, type AcademyTab } from './academy-lms';

const LABELS = {
  Learning: 'academy.learning',
  Certificates: 'academy.certificates',
  Rooms: 'academy.rooms',
  Videos: 'academy.videos',
  Programmes: 'academy.programmes',
} as const;

export function AcademySections({ current }: { current: AcademyTab | null }) {
  return (
    <Tabs
      label={copyText('academy.academy.sections')}
      current={current === null ? '' : academyTabHref(current)}
      items={academyTabs.map(([name]) => ({ label: copyText(LABELS[name]), href: academyTabHref(name) }))}
    />
  );
}

export function AcademySectionTabs({ current, away = false, onLeave }: { current: AcademyTab; away?: boolean; onLeave?: () => void }) {
  return (
    <SectionTabs<AcademyTab>
      label={copyText('academy.academy.sections')}
      value={current}
      items={academyTabs.map(([name]) => ({ value: name, label: copyText(LABELS[name]) }))}
      onChange={(next) => {
        onLeave?.();
        if (next !== current || away) navigate(academyTabHref(next));
      }}
    />
  );
}

export function AcademySectionSwitch({ current, onLeave }: { current: AcademyTab; onLeave?: () => void }) {
  return (
    <Segmented
      label={copyText('academy.academy.sections')}
      value={current}
      options={academyTabs.map(([name]) => ({ value: name, label: copyText(LABELS[name]) }))}
      onChange={(next) => {
        onLeave?.();
        navigate(academyTabHref(next));
      }}
    />
  );
}
