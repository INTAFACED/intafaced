import { lazyPart } from '../../shared/lazy-room';

export const OfficialChannels = lazyPart(() => import('./help/OfficialChannelsRoom').then((m) => ({ default: m.OfficialChannelsPart })));
export const WayInNote = lazyPart(() => import('./way-in-desk/WayInNote').then((m) => ({ default: m.WayInNote })));
