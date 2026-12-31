#!/usr/bin/env node
/**
 * Compares two folders of the ruler's pictures, one of before and one of after, and says for each that isn't the same how many points differ and where.
 * With a third folder, a second run of the same build as the first, it leaves out what differs between those two as well: that moves by itself.
 *
 *   node apps/customer/speed/pictures.mjs <before> <after> [<before, once more>]
 */
import fs from 'node:fs';
import path from 'node:path';
import { openBrowser } from './replay.mjs';

const [before, after, again] = process.argv.slice(2);
if (!before || !after) throw new Error('Two folders: node apps/customer/speed/pictures.mjs <before> <after> [<before, once more>]');
const at = (folder, name) => (folder && fs.existsSync(path.join(folder, name)) ? fs.readFileSync(path.join(folder, name)) : null);
const link = (bytes) => bytes && `data:image/png;base64,${bytes.toString('base64')}`;

/** In the page: the points that differ between the first two and are the same in the first and the third. */
async function differ([one, two, three]) {
  // Two runs of one build already differ by a step or two where something half clear lies over something else.
  const UNSEEN = 4;
  const points = async (address) => {
    if (!address) return null;
    const image = await createImageBitmap(await (await fetch(address)).blob());
    const canvas = new OffscreenCanvas(image.width, image.height);
    const draws = canvas.getContext('2d', { willReadFrequently: true });
    draws.drawImage(image, 0, 0);
    return draws.getImageData(0, 0, image.width, image.height);
  };
  const [a, b, c] = await Promise.all([one, two, three].map(points));
  if (a.width !== b.width || a.height !== b.height) return { size: `${a.width}x${a.height} and ${b.width}x${b.height}` };
  const off = (x, y, i) => Math.max(...[0, 1, 2, 3].map((n) => Math.abs(x.data[i + n] - y.data[i + n])));
  const found = { points: 0, most: 0, itself: 0, box: [Infinity, Infinity, 0, 0] };
  for (let i = 0; i < a.data.length; i += 4) {
    const far = off(a, b, i);
    if (far <= UNSEEN) continue;
    if (c && off(a, c, i) > 0) {
      found.itself++;
      continue;
    }
    found.points++;
    found.most = Math.max(found.most, far);
    const [x, y] = [(i / 4) % a.width, Math.floor(i / 4 / a.width)];
    found.box = [Math.min(found.box[0], x), Math.min(found.box[1], y), Math.max(found.box[2], x), Math.max(found.box[3], y)];
  }
  return found;
}

const { chromium } = await import('@playwright/test');
const browser = await openBrowser(chromium);
const page = await browser.newPage();
let same = 0;
for (const name of fs
  .readdirSync(before)
  .filter((one) => one.endsWith('.png'))
  .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
  const [one, two, three] = [at(before, name), at(after, name), at(again, name)];
  if (!two) console.log(`${name}: isn't there after`);
  else if (one.equals(two)) same++;
  else {
    const { size, points, most, itself, box } = await page.evaluate(differ, [link(one), link(two), link(three)]);
    if (size) console.log(`${name}: another size, ${size}`);
    else if (points === 0) same++;
    else console.log(`${name}: ${points} points differ, by ${most} of 255 at most, between ${box.slice(0, 2)} and ${box.slice(2)}`);
    if (itself) console.log(`${name}: ${itself} points move by themselves and aren't counted`);
  }
}
console.log(`${same} the same`);
await browser.close();
