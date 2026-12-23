#!/usr/bin/env node
/**
 * Build the encrypted Contribute config from gitignored sources.
 *
 * Email:     process.env.CONTRIBUTE_EMAIL (never hardcode it)
 * Sources:   process.env.SITE_SOURCE_DIR, or ./private
 *            submissions-log.json
 *            contribute-branches.json
 * Output:    private/contribute.json
 *
 * Keep family-branch labels, the submission log, and the destination email
 * out of tracked files. Encrypt the generated JSON with scripts/encrypt.mjs.
 */

import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_DIR = path.resolve(process.env.SITE_SOURCE_DIR || path.join(ROOT, 'private'));
const LOG_PATH = path.join(SOURCE_DIR, 'submissions-log.json');
const BRANCHES_PATH = path.join(SOURCE_DIR, 'contribute-branches.json');
const OUTPUT = path.join(SOURCE_DIR, 'contribute.json');

function requireEmail() {
  const email = process.env.CONTRIBUTE_EMAIL;
  if (typeof email !== 'string' || !email.includes('@') || email.trim() !== email || email.length < 5) {
    console.error('Set CONTRIBUTE_EMAIL in the environment before running this script.');
    process.exit(1);
  }
  return email;
}

async function readOptionalJson(filePath) {
  try {
    await access(filePath, fsConstants.R_OK);
  } catch {
    return null;
  }
  return JSON.parse(await readFile(filePath, 'utf8'));
}

function normalizeBranches(parsed) {
  if (parsed == null) return [];
  if (!Array.isArray(parsed)) {
    throw new Error('contribute-branches.json must be an array.');
  }
  return parsed.map((entry) => {
    if (typeof entry === 'string' && entry.trim()) return entry.trim();
    if (entry && typeof entry.label === 'string' && entry.label.trim()) return entry.label.trim();
    throw new Error('Each branch label must be a string or { label }.');
  });
}

function normalizeLog(parsed) {
  if (parsed == null) return [];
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
  const branches = normalizeBranches(await readOptionalJson(BRANCHES_PATH));
  const submissions = normalizeLog(await readOptionalJson(LOG_PATH));
  const payload = { email, branches, submissions };

  await mkdir(SOURCE_DIR, { recursive: true });
  await writeFile(OUTPUT, `${JSON.stringify(payload, null, 2)}\n`);
  console.log(
    `Wrote ${path.relative(ROOT, OUTPUT)} with ${branches.length} branches and ${submissions.length} log entries`,
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
