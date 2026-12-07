#!/usr/bin/env node
/**
 * Writes `src/redesign/stored-shapes.json`: for each route in `src/redesign/stored-sources.json`, the status and the
 * top-level field names and JSON types of the stored answer the redesign's front end gets in its own package
 * (INTAFACED/INTAFACED-redesign, private). Names and types only: no value is ever written, because those stored answers
 * are a recording and may hold the recorded account's data (intafaced#14385 and its siblings).
 *
 *   node services/svc-edge/scripts/stored-shapes.mjs          write the file (needs read access to the private repo)
 *   node services/svc-edge/scripts/stored-shapes.mjs --check  fail when the file is stale; says so and passes when the
 *                                                              private repo cannot be read here (CI has no access)
 *
 * A route with only a backend tool (no stand-in) has no stored body: its shape is its recorded status alone
 * (`fields: null`), read from the backend manifest.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const REPO = 'INTAFACED/INTAFACED-redesign';
const MANIFEST = 'agentenv/envs/ref-app/manifest.json';
const here = new URL('../src/redesign/', import.meta.url);
const SOURCES = new URL('stored-sources.json', here);
const OUT = new URL('stored-shapes.json', here);

function readPrivate(path) {
  return execFileSync('gh', ['api', '-H', 'Accept: application/vnd.github.raw', `repos/${REPO}/contents/${path}`], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/** The JSON type of one value, as the stored-shape check compares it. */
export function jsonType(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/** One stored answer's shape: its top-level names and types; an empty or non-object body has none. */
export function shapeOf(text) {
  const trimmed = text.trim();
  if (trimmed === '') return { body: 'empty', fields: {} };
  const value = JSON.parse(trimmed);
  if (jsonType(value) !== 'object') return { body: jsonType(value), fields: {} };
  return { body: 'object', fields: Object.fromEntries(Object.entries(value).map(([k, v]) => [k, jsonType(v)])) };
}

export function build(sources, read) {
  let manifest;
  const tools = () => {
    manifest ??= JSON.parse(read(MANIFEST)).normalized_result.tools;
    return manifest;
  };
  const routes = {};
  for (const source of sources) {
    const tool = source.backendTool ? tools().find((t) => t.name === source.backendTool) : undefined;
    if (source.backendTool && !tool) throw new Error(`${source.route}: backend tool ${source.backendTool} is not in ${MANIFEST}`);
    const status = tool?.statuses?.[0] ?? 200;
    if (source.standIn) routes[source.route] = { status, ...shapeOf(read(source.standIn)) };
    else routes[source.route] = { status, body: 'unrecorded', fields: null };
  }
  return routes;
}

function render(routes) {
  return `${JSON.stringify(routes, null, 2)}\n`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const sources = JSON.parse(fs.readFileSync(SOURCES, 'utf8'));
  let routes;
  try {
    routes = build(sources, readPrivate);
  } catch (error) {
    if (process.argv.includes('--check')) {
      console.log(`stored-shapes: ${REPO} cannot be read here, so the check is not run (${String(error).split('\n')[0]})`);
      process.exit(0);
    }
    throw error;
  }
  const text = render(routes);
  if (process.argv.includes('--check')) {
    const now = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
    if (now !== text) {
      console.error('stored-shapes: src/redesign/stored-shapes.json is stale; run node services/svc-edge/scripts/stored-shapes.mjs');
      process.exit(1);
    }
    console.log(`stored-shapes: ${Object.keys(routes).length} routes current`);
  } else {
    fs.writeFileSync(OUT, text);
    console.log(`stored-shapes: wrote ${Object.keys(routes).length} routes`);
  }
}
