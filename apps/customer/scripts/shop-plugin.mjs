import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../services/svc-get-paid/woocommerce/', import.meta.url));
const NAME = 'intafaced-for-woocommerce';

/** Each file of the plugin for WooCommerce with its name in the shop's folder, as it lies in the repository. */
export const shopPluginFiles = () =>
  readdirSync(join(ROOT, NAME), { recursive: true, withFileTypes: true })
    .filter((one) => one.isFile())
    .map((one) => join(one.parentPath, one.name))
    .sort()
    .map((file) => [relative(ROOT, file).replaceAll('\\', '/'), readFileSync(file, 'utf8')]);

/** Puts them into the one module that Get paid loads when a seller asks for the plugin (live/rooms/get-paid/plugin-files.ts). */
export const shopPlugin = () => ({
  name: 'intafaced-shop-plugin',
  load(id) {
    if (/\/get-paid\/plugin-files\.ts$/.test(id.replaceAll('\\', '/')))
      return `export const pluginFiles = ${JSON.stringify(shopPluginFiles())};`;
  },
});
