import { lazyPart } from '../../shared/lazy-room';

export const OfficialChannels = lazyPart(() => import('./help/OfficialChannelsRoom').then((m) => ({ default: m.OfficialChannelsPart })));
