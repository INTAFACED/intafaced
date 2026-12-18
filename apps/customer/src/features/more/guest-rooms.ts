import { lazyRoom } from '../../shared/lazy-room';

export const GuestVerify = lazyRoom(() => import('./GuestVerify').then((m) => ({ default: m.GuestVerify })));
export const GuestRequest = lazyRoom(() => import('./guest-request/GuestRequestRoom').then((m) => ({ default: m.GuestRequestRoom })));
export const GuestChat = lazyRoom(() => import('./SupportChat').then((m) => ({ default: m.SupportChatRoom })));
export const GuestNewRequest = lazyRoom(() => import('./SupportGuest').then((m) => ({ default: m.GuestNewRequest })));
