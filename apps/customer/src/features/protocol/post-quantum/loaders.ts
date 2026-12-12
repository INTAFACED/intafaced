import { lazyRoom } from '../../../shared/lazy-room';

export const PostQuantumRoom = lazyRoom(() => import('./PostQuantumRoom').then((m) => ({ default: m.PostQuantumRoom })));
