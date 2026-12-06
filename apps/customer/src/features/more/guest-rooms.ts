import { lazyRoom } from '../../shared/lazy-room';

// A guest's support links (SP-tickets-01) load only when one is opened.
export const GuestVerify = lazyRoom(() => import('./GuestVerify').then((m) => ({ default: m.GuestVerify })));
export const GuestRequest = lazyRoom(() => import('./guest-request/GuestRequestRoom').then((m) => ({ default: m.GuestRequestRoom })));
// Live chat as a guest (SP-chat-01).
export const GuestChat = lazyRoom(() => import('./SupportChat').then((m) => ({ default: m.SupportChatRoom })));
export const GuestNewRequest = lazyRoom(() => import('./SupportGuest').then((m) => ({ default: m.GuestNewRequest })));
