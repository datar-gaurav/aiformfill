// AES-GCM encryption with a PBKDF2-derived key. See design.md §6.
// The derived key never touches disk; callers keep it in memory only (see session.ts).

import type { Envelope } from '@shared/types';
import { PBKDF2_ITERATIONS } from '@shared/constants';

const VAULT_CHECK_PLAINTEXT = 'AIFF_OK';

function toBase64(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (const b of arr) binary += String.fromCharCode(b);
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function generateSalt(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(16));
}

export async function deriveKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptJson(key: CryptoKey, data: unknown): Promise<Envelope> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify(data));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, plaintext);
  return { v: 1, iv: toBase64(iv), ct: toBase64(ct) };
}

export async function decryptJson<T>(key: CryptoKey, envelope: Envelope): Promise<T> {
  const iv = fromBase64(envelope.iv);
  const ct = fromBase64(envelope.ct);
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, ct as BufferSource);
  return JSON.parse(new TextDecoder().decode(plaintext)) as T;
}

/** Throws if the passphrase is wrong (AES-GCM auth-tag verification failure). */
export async function makeVaultCheck(key: CryptoKey): Promise<Envelope> {
  return encryptJson(key, VAULT_CHECK_PLAINTEXT);
}

export async function verifyVaultCheck(key: CryptoKey, envelope: Envelope): Promise<boolean> {
  try {
    const value = await decryptJson<string>(key, envelope);
    return value === VAULT_CHECK_PLAINTEXT;
  } catch {
    return false;
  }
}
