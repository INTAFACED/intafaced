export const isDeveloperRoom = (path: string): boolean => (path.split(/[?#]/)[0] ?? path) === '/pay/developer';

export const loadDeveloperBar = () => import('./DeveloperBar').then((module) => ({ default: module.DeveloperBar }));
