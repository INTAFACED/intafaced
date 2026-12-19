import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { format, resolveConfig } from 'prettier';
import { productNames, renderAppCss, renderLegacyCss, renderLitCss, renderTokensCss, syncConsoleTokensCss, type Product } from './index.js';
import { renderReference } from './reference.js';

function writeConsoleCss(): void {
  const target = fileURLToPath(new URL('../tokens.css', import.meta.url));
  writeFileSync(target, syncConsoleTokensCss(readFileSync(target, 'utf8')));
  process.stdout.write(`wrote ${target}\n`);
}

export function writeThemeCss(): void {
  for (const [rel, content] of [
    ['../theme/tokens.css', renderTokensCss()],
    ['../theme/customer-legacy.css', renderLegacyCss()],
  ] as const) {
    const target = fileURLToPath(new URL(rel, import.meta.url));
    writeFileSync(target, content);
    process.stdout.write(`wrote ${target}\n`);
  }
}

export async function writeLitCss(): Promise<void> {
  const target = fileURLToPath(new URL('../lit/lit.css', import.meta.url));
  const options = (await resolveConfig(target)) ?? {};
  writeFileSync(target, await format(renderLitCss(), { ...options, filepath: target }));
  process.stdout.write(`wrote ${target}\n`);
}

export async function writeAppCss(): Promise<void> {
  const target = fileURLToPath(new URL('../app/app.css', import.meta.url));
  const options = (await resolveConfig(target)) ?? {};
  writeFileSync(target, await format(renderAppCss(), { ...options, filepath: target }));
  process.stdout.write(`wrote ${target}\n`);
}

export async function referencePage(product: Product): Promise<{ target: string; page: string }> {
  const target = fileURLToPath(new URL(`./products/${product}.md`, import.meta.url));
  const options = (await resolveConfig(target)) ?? {};
  return { target, page: await format(renderReference(product), { ...options, filepath: target }) };
}

async function writeReferencePages(): Promise<void> {
  for (const product of productNames) {
    const { target, page } = await referencePage(product);
    writeFileSync(target, page);
    process.stdout.write(`wrote ${target}\n`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeConsoleCss();
  writeThemeCss();
  await writeLitCss();
  await writeAppCss();
  await writeReferencePages();
}
