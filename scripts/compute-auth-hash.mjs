#!/usr/bin/env node
/**
 * Print AUTH_TOKEN_HASH for the Contribute Worker.
 * Reads the family passphrase from SITE_PASSPHRASE only.
 * Never commit the passphrase or the derived token.
 */

import { webcrypto } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ARCHIVE_TOKEN_SALT = 'fha-contribute-archive-token-v1';
export const ARCHIVE_TOKEN_ITERATIONS = 210000;
export const ARCHIVE_TOKEN_BITS = 256;

function requirePassphrase() {
  const passphrase = process.env.SITE_PASSPHRASE;
  if (typeof passphrase !== 'string' || passphrase.length === 0) {
    console.error('Set SITE_PASSPHRASE in the environment before running this script.');
    process.exit(1);
  }
  return passphrase;
}

function toHex(buffer) {
  return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function deriveArchiveToken(passphrase) {
  const material = await webcrypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await webcrypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: new TextEncoder().encode(ARCHIVE_TOKEN_SALT),
      iterations: ARCHIVE_TOKEN_ITERATIONS,
      hash: 'SHA-256',
    },
    material,
    ARCHIVE_TOKEN_BITS,
  );
  return toHex(bits);
}

export async function hashArchiveToken(token) {
  const digest = await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return toHex(digest);
}

async function main() {
  const token = await deriveArchiveToken(requirePassphrase());
  const hash = await hashArchiveToken(token);
  console.log(hash);
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
