import type { TestProject } from 'vitest/node';
import { founderSession, founders, type Claims } from './identity';

declare module 'vitest' {
  export interface ProvidedContext {
    operators: [Claims, Claims];
  }
}

export default async function setup(project: TestProject) {
  const [a, b] = founders();
  project.provide('operators', [await founderSession(a), await founderSession(b)]);
}
