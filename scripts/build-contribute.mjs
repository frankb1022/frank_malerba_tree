#!/usr/bin/env node
/**
 * Build the Contribute page from the tracked template.
 * Real family-line labels stay in the gitignored private/ folder.
 *
 * Optional labels: private/contribute-branches.json
 * Output: private/contribute.html
 */

import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_DIR = path.resolve(process.env.SITE_SOURCE_DIR || path.join(ROOT, 'private'));
const TEMPLATE = path.join(ROOT, 'scripts', 'contribute-template.html');
const LABELS = path.join(SOURCE_DIR, 'contribute-branches.json');
const OUTPUT = path.join(SOURCE_DIR, 'contribute.html');

const GENERIC_OPTIONS = [
  ['General / Multiple Lines', 'General / Multiple Lines'],
  ['Family line A', 'Family line A'],
  ['Family line B', 'Family line B'],
  ['Family line C', 'Family line C'],
  ['Family line D', 'Family line D'],
  ['Family line E', 'Family line E'],
  ['Family line F', 'Family line F'],
];

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function optionHtml(pairs) {
  return pairs
    .map(([value, label]) => `              <option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`)
    .join('\n');
}

async function readLabels() {
  try {
    await access(LABELS, fsConstants.R_OK);
  } catch {
    return GENERIC_OPTIONS;
  }
  const parsed = JSON.parse(await readFile(LABELS, 'utf8'));
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error('contribute-branches.json must be a non-empty array.');
  }
  return parsed.map((entry) => {
    if (typeof entry === 'string') return [entry, entry];
    if (entry && typeof entry.value === 'string' && typeof entry.label === 'string') {
      return [entry.value, entry.label];
    }
    throw new Error('Each branch label must be a string or { value, label }.');
  });
}

async function main() {
  const template = await readFile(TEMPLATE, 'utf8');
  if (!template.includes('<!--__BRANCH_OPTIONS__-->')) {
    throw new Error('Contribute template is missing the branch placeholder.');
  }
  const options = optionHtml(await readLabels());
  const html = template.replace(
    /<!--__BRANCH_OPTIONS__-->[\s\S]*?<\/select>/,
    `<!-- branch options -->\n${options}\n            </select>`,
  );
  await mkdir(SOURCE_DIR, { recursive: true });
  await writeFile(OUTPUT, html);
  console.log(`Wrote ${path.relative(ROOT, OUTPUT)}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
