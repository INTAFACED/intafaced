import type { developersCopy } from './developers-copy';

export type PortalCopy = ReturnType<typeof developersCopy.useCopy>['t'];
type SectionKey = Extract<Parameters<PortalCopy>[0], `section_${string}`>;
type BlockerKey = Extract<Parameters<PortalCopy>[0], `blocker_${string}`>;

const key = (id: string) => id.replace(/-/g, '_');
export const sectionKey = (id: string) => `section_${key(id)}` as SectionKey;
export const blockerKey = (id: string) => `blocker_${key(id)}` as BlockerKey;
