import { useSyncExternalStore } from 'react';
import type { Known, Live } from '../plug';

export const useLive = <T>(one: Live<T>): Known<T> => useSyncExternalStore(one.watch, one.read);
