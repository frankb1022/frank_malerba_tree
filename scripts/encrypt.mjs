#!/usr/bin/env node
/**
 * Encrypt the family-history payloads for the static portal.
 *
 * Passphrase: process.env.SITE_PASSPHRASE (never hardcode it).
 * Sources:    process.env.SITE_SOURCE_DIR, or ./private
 *
 * Expected source filenames (generic on purpose):
 *   family-tree.html
 *   family-history.html
 *   heritage.html
 *   map.html
 *   compendium.pdf
 *   family.ged
 *   contribute.json
 *
 * Pass --only contribute.html.enc to encrypt a single payload without
 * rewriting the other ciphertext files.
 */

import { webcrypto } from 'node:crypto';
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MAGIC = Buffer.from('FHE1', 'ascii');
const VERSION = 1;
const KDF_PBKDF2_SHA256 = 1;
const ITERATIONS = 600_000;
const SALT_LEN = 16;
const IV_LEN = 12;
const KEY_LEN = 32;
const HEADER_LEN = 4 + 1 + 1 + 4 + SALT_LEN + IV_LEN;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_DIR = path.resolve(process.env.SITE_SOURCE_DIR || path.join(ROOT, 'private'));
const OUT_DIR = path.join(ROOT, 'data');

const PAYLOADS = [
  { sources: ['family-tree.html', 'tree.html'], dest: 'tree.html.enc' },
  { sources: ['family-history.html', 'history.html'], dest: 'history.html.enc' },
  { sources: ['heritage.html'], dest: 'heritage.html.enc' },
  { sources: ['map.html'], dest: 'map.html.enc' },
  { sources: ['compendium.pdf', 'family-history-compendium.pdf'], dest: 'compendium.pdf.enc' },
  { sources: ['family.ged', 'family-history.ged'], dest: 'family.ged.enc' },
  { sources: ['contribute.json', 'contribute.html'], dest: 'contribute.html.enc', optional: true },
];

function selectedPayloads() {
  const onlyIndex = process.argv.indexOf('--only');
  if (onlyIndex < 0) return PAYLOADS;
  const dest = process.argv[onlyIndex + 1];
  if (!dest) {
    console.error('Pass a destination name after --only, for example contribute.html.enc');
    process.exit(1);
  }
  const match = PAYLOADS.filter((payload) => payload.dest === dest || payload.dest === `${dest}.enc`);
  if (!match.length) {
    console.error(`Unknown payload for --only: ${dest}`);
    process.exit(1);
  }
  return match.map((payload) => ({ ...payload, optional: false }));
}

function requirePassphrase() {
  const passphrase = process.env.SITE_PASSPHRASE;
  if (typeof passphrase !== 'string' || passphrase.length === 0) {
    console.error('Set SITE_PASSPHRASE in the environment before running this script.');
    process.exit(1);
  }
  return passphrase;
}

async function firstExisting(dir, names) {
  for (const name of names) {
    const candidate = path.join(dir, name);
    try {
      await access(candidate, fsConstants.R_OK);
      return candidate;
    } catch {
      // try the next alias
    }
  }
  return null;
}

async function deriveKey(passphrase, salt) {
  const material = await webcrypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return webcrypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations: ITERATIONS,
      hash: 'SHA-256',
    },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function encryptBytes(passphrase, plaintext) {
  const salt = webcrypto.getRandomValues(new Uint8Array(SALT_LEN));
  const iv = webcrypto.getRandomValues(new Uint8Array(IV_LEN));
  const key = await deriveKey(passphrase, salt);
  const ciphertext = new Uint8Array(
    await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext),
  );

  const header = Buffer.alloc(HEADER_LEN);
  MAGIC.copy(header, 0);
  header.writeUInt8(VERSION, 4);
  header.writeUInt8(KDF_PBKDF2_SHA256, 5);
  header.writeUInt32BE(ITERATIONS, 6);
  Buffer.from(salt).copy(header, 10);
  Buffer.from(iv).copy(header, 26);

  return Buffer.concat([header, Buffer.from(ciphertext)]);
}

async function decryptBytes(passphrase, blob) {
  if (blob.length < HEADER_LEN + 16) {
    throw new Error('Ciphertext is too short.');
  }
  if (!blob.subarray(0, 4).equals(MAGIC)) {
    throw new Error('Unrecognized ciphertext header.');
  }
  const version = blob.readUInt8(4);
  const kdf = blob.readUInt8(5);
  const iterations = blob.readUInt32BE(6);
  if (version !== VERSION || kdf !== KDF_PBKDF2_SHA256 || iterations !== ITERATIONS) {
    throw new Error('Unsupported ciphertext parameters.');
  }
  const salt = blob.subarray(10, 26);
  const iv = blob.subarray(26, 38);
  const ciphertext = blob.subarray(HEADER_LEN);
  const key = await deriveKey(passphrase, salt);
  const plain = await webcrypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  return Buffer.from(plain);
}

function patchTreeHtml(plaintext, dest) {
  if (dest !== 'tree.html.enc') return plaintext;
  let text = plaintext.toString('utf8');
  if (text.includes('unknown:')) return plaintext;
  const patched = text.replace(
    /(unverified:\s*\{[^}]+\})/,
    "$1,\n    unknown: { label: 'Unknown', dash: '2 3' }",
  );
  return Buffer.from(patched, 'utf8');
}

async function main() {
  const passphrase = requirePassphrase();
  await mkdir(OUT_DIR, { recursive: true });

  for (const payload of selectedPayloads()) {
    const sourcePath = await firstExisting(SOURCE_DIR, payload.sources);
    if (!sourcePath) {
      if (payload.optional) {
        console.log(`Skipping ${payload.dest}; no source file in ${SOURCE_DIR}.`);
        continue;
      }
      console.error(
        `Missing source for ${payload.dest}. Looked in ${SOURCE_DIR} for: ${payload.sources.join(', ')}`,
      );
      process.exit(1);
    }

    const plaintext = patchTreeHtml(await readFile(sourcePath), payload.dest);
    const encrypted = await encryptBytes(passphrase, plaintext);
    const roundTrip = await decryptBytes(passphrase, encrypted);
    if (!roundTrip.equals(plaintext)) {
      throw new Error(`Round-trip check failed for ${payload.dest}`);
    }

    const destPath = path.join(OUT_DIR, payload.dest);
    await writeFile(destPath, encrypted);
    console.log(`Wrote ${path.relative(ROOT, destPath)} (${encrypted.length} bytes)`);
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}

export { decryptBytes, encryptBytes, HEADER_LEN, ITERATIONS };
