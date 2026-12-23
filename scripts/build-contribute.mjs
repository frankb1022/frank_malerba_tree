#!/usr/bin/env node
/**
 * Build the Contribute page from the tracked template plus gitignored sources.
 *
 * Email:     process.env.CONTRIBUTE_EMAIL (never hardcode it)
 * Sources:   process.env.SITE_SOURCE_DIR, or ./private
 *            submissions-log.json
 *            contribute-branches.json
 * Output:    private/contribute.html
 *
 * Keep family-branch labels, the submission log, and the destination email
 * out of tracked files. Encrypt the generated HTML with scripts/encrypt.mjs.
 */

import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_DIR = path.resolve(process.env.SITE_SOURCE_DIR || path.join(ROOT, 'private'));
const TEMPLATE = path.join(ROOT, 'scripts', 'contribute-template.html');
const LOG_PATH = path.join(SOURCE_DIR, 'submissions-log.json');
const BRANCHES_PATH = path.join(SOURCE_DIR, 'contribute-branches.json');
const OUTPUT = path.join(SOURCE_DIR, 'contribute.html');

const EMAIL_PLACEHOLDER = '/*__CONTRIBUTE_EMAIL__*/""';
const BRANCHES_PLACEHOLDER = '/*__BRANCHES_JSON__*/[]';
const SUBMISSIONS_PLACEHOLDER = '/*__SUBMISSIONS_JSON__*/[]';

function requireEmail() {
  const email = process.env.CONTRIBUTE_EMAIL;
  if (typeof email !== 'string' || !email.includes('@') || email.trim() !== email || email.length < 5) {
    console.error('Set CONTRIBUTE_EMAIL in the environment before running this script.');
    process.exit(1);
  }
  return email;
}

function jsonLiteral(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

async function readJson(filePath, label) {
  try {
    await access(filePath, fsConstants.R_OK);
  } catch {
    throw new Error(`Missing ${label} at ${filePath}`);
  }
  return JSON.parse(await readFile(filePath, 'utf8'));
}

function normalizeBranches(parsed) {
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error('contribute-branches.json must be a non-empty array.');
  }
  return parsed.map((entry) => {
    if (typeof entry === 'string' && entry.trim()) return entry.trim();
    if (entry && typeof entry.label === 'string' && entry.label.trim()) return entry.label.trim();
    throw new Error('Each branch label must be a string or { label }.');
  });
}

function normalizeLog(parsed) {
  if (!Array.isArray(parsed)) {
    throw new Error('submissions-log.json must be a JSON array.');
  }
  return parsed.map((entry, index) => {
    if (!entry || typeof entry !== 'object') {
      throw new Error(`Submission ${index + 1} must be an object.`);
    }
    const status = entry.status;
    if (!['Received', 'Researching', 'Added to Tree'].includes(status)) {
      throw new Error(`Submission ${index + 1} has an unsupported status.`);
    }
    return {
      date: String(entry.date || ''),
      submittedBy: String(entry.submittedBy || ''),
      branch: String(entry.branch || ''),
      topic: String(entry.topic || ''),
      notes: String(entry.notes || ''),
      attachments: Array.isArray(entry.attachments)
        ? entry.attachments.map((item) => String(item))
        : entry.attachments
          ? [String(entry.attachments)]
          : [],
      status,
      outcome: String(entry.outcome || ''),
    };
  });
}

async function main() {
  const email = requireEmail();
  const template = await readFile(TEMPLATE, 'utf8');
  if (
    !template.includes(EMAIL_PLACEHOLDER) ||
    !template.includes(BRANCHES_PLACEHOLDER) ||
    !template.includes(SUBMISSIONS_PLACEHOLDER)
  ) {
    throw new Error('Contribute template is missing a data placeholder.');
  }

  const branches = normalizeBranches(await readJson(BRANCHES_PATH, 'contribute-branches.json'));
  const submissions = normalizeLog(await readJson(LOG_PATH, 'submissions-log.json'));
  const html = template
    .replace(EMAIL_PLACEHOLDER, jsonLiteral(email))
    .replace(BRANCHES_PLACEHOLDER, jsonLiteral(branches))
    .replace(SUBMISSIONS_PLACEHOLDER, jsonLiteral(submissions));

  await mkdir(SOURCE_DIR, { recursive: true });
  await writeFile(OUTPUT, html);
  console.log(
    `Wrote ${path.relative(ROOT, OUTPUT)} with ${branches.length} branches and ${submissions.length} log entries`,
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
