import { randomBytes } from 'node:crypto';
import postgres from 'postgres';

/** A new, empty database beside the one that is given, so that test files that run at the same time never meet in one. */
export async function ownDatabase(beside: string): Promise<string> {
  const name = `test_${randomBytes(6).toString('hex')}`;
  const admin = postgres(beside, { infer: true, max: 1, onnotice: () => undefined });
  await admin.unsafe(`CREATE DATABASE ${name}`);
  await admin.end();
  return Object.assign(new URL(beside), { pathname: `/${name}` }).href;
}
