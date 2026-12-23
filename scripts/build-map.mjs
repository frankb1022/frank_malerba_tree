#!/usr/bin/env node
/**
 * Build a standalone Locations Map HTML file from a local source dataset.
 * The generated HTML stays in the gitignored private/ folder and is encrypted
 * by scripts/encrypt.mjs. Do not commit the generated file.
 *
 * Source: process.env.SITE_MAP_SOURCE, or private/map-locations-source.tsx
 * Output: private/map.html (or SITE_SOURCE_DIR/map.html)
 */

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_DIR = path.resolve(process.env.SITE_SOURCE_DIR || path.join(ROOT, 'private'));
const MAP_SOURCE = path.resolve(
  process.env.SITE_MAP_SOURCE || path.join(SOURCE_DIR, 'map-locations-source.tsx'),
);
const TEMPLATE = path.join(ROOT, 'scripts', 'map-template.html');
const OUTPUT = path.join(SOURCE_DIR, 'map.html');

function extractObjectLiteral(sourceText, marker, openChar, closeToken) {
  const start = sourceText.indexOf(marker);
  if (start < 0) {
    throw new Error(`Could not find ${marker} in the map source.`);
  }
  const litStart = sourceText.indexOf(openChar, start);
  const litEnd = sourceText.indexOf(closeToken, litStart);
  if (litStart < 0 || litEnd < 0) {
    throw new Error(`Could not parse ${marker}.`);
  }
  return sourceText.slice(litStart, litEnd + closeToken.length - 1);
}

function extractPlaces(sourceText) {
  const literal = extractObjectLiteral(sourceText, 'const PLACES', '[', '];');
  const places = Function(`"use strict"; return (${literal});`)();
  if (!Array.isArray(places) || places.length === 0) {
    throw new Error('Locations array is empty.');
  }
  for (const place of places) {
    if (
      !place ||
      typeof place.id !== 'string' ||
      typeof place.lat !== 'number' ||
      typeof place.lng !== 'number'
    ) {
      throw new Error('A location record is missing id or coordinates.');
    }
  }
  return places;
}

async function main() {
  const [sourceText, template] = await Promise.all([
    readFile(MAP_SOURCE, 'utf8'),
    readFile(TEMPLATE, 'utf8'),
  ]);
  const places = extractPlaces(sourceText);
  const labelsLiteral = extractObjectLiteral(sourceText, 'const BRANCH_LABEL', '{', '};');
  const labels = Function(`"use strict"; return (${labelsLiteral});`)();
  const json = JSON.stringify(places).replace(/</g, '\\u003c');
  const labelsJson = JSON.stringify(labels).replace(/</g, '\\u003c');
  if (!template.includes('/*__PLACES_JSON__*/[]') || !template.includes('/*__BRANCH_LABEL_JSON__*/')) {
    throw new Error('Map template is missing a data placeholder.');
  }
  const html = template
    .replace('/*__PLACES_JSON__*/[]', json)
    .replace(
      /\/\*__BRANCH_LABEL_JSON__\*\/\{[\s\S]*?\}/,
      labelsJson,
    );
  await mkdir(SOURCE_DIR, { recursive: true });
  await writeFile(OUTPUT, html);
  console.log(`Wrote ${path.relative(ROOT, OUTPUT)} with ${places.length} locations`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
