import { gcm } from '@noble/ciphers/aes.js';
import { randomBytes } from '@noble/ciphers/utils.js';
import { pbkdf2, pbkdf2Async } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';

export const VAULT_PBKDF2_ITERATIONS = 120_000;
export const PIN_PBKDF2_ITERATIONS = 30_000;
const PIN_HASH_PREFIX = 'pbkdf2_pin_v1$';

export interface EncryptedEnvelope {
  v: 1;
  alg: 'AES-256-GCM';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
}

export interface E2eeWorkspaceEnvelope extends EncryptedEnvelope {
  e2ee: true;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function isEncryptedEnvelope(value: unknown): value is EncryptedEnvelope {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Record<string, unknown>;
  return (
    obj.v === 1 &&
    obj.alg === 'AES-256-GCM' &&
    obj.kdf === 'PBKDF2-SHA256' &&
    typeof obj.iterations === 'number' &&
    Number.isFinite(obj.iterations) &&
    obj.iterations >= 10000 &&
    typeof obj.salt === 'string' &&
    obj.salt.length > 0 &&
    typeof obj.iv === 'string' &&
    obj.iv.length > 0 &&
    typeof obj.ciphertext === 'string' &&
    obj.ciphertext.length > 0
  );
}

export function isE2eeWorkspaceEnvelope(value: unknown): value is E2eeWorkspaceEnvelope {
  if (!isEncryptedEnvelope(value)) return false;
  return (value as unknown as Record<string, unknown>).e2ee === true;
}

export async function deriveAesKey(
  passphrase: string,
  saltBytes: Uint8Array,
  iterations = VAULT_PBKDF2_ITERATIONS
): Promise<Uint8Array> {
  return pbkdf2Async(sha256, passphrase, saltBytes, {
    c: iterations,
    dkLen: 32,
    asyncTick: 4,
  });
}

export function encryptTextWithKey(
  plaintext: string,
  key: Uint8Array,
  saltBase64: string,
  iterations = VAULT_PBKDF2_ITERATIONS
): EncryptedEnvelope {
  const iv = randomBytes(12);
  const plainBytes = textEncoder.encode(plaintext);
  const cipher = gcm(key, iv);
  const encrypted = cipher.encrypt(plainBytes);
  return {
    v: 1,
    alg: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations,
    salt: saltBase64,
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(encrypted),
  };
}

export function decryptTextWithKey(
  envelope: EncryptedEnvelope,
  key: Uint8Array
): string {
  const iv = base64ToBytes(envelope.iv);
  const cipherBytes = base64ToBytes(envelope.ciphertext);
  const cipher = gcm(key, iv);
  const plainBytes = cipher.decrypt(cipherBytes);
  return textDecoder.decode(plainBytes);
}

export async function encryptWithPassphrase(
  plaintext: string,
  passphrase: string
): Promise<{ envelope: EncryptedEnvelope; key: Uint8Array; saltBase64: string }> {
  const saltBytes = randomBytes(16);
  const saltBase64 = bytesToBase64(saltBytes);
  const key = await deriveAesKey(passphrase, saltBytes, VAULT_PBKDF2_ITERATIONS);
  const envelope = encryptTextWithKey(plaintext, key, saltBase64, VAULT_PBKDF2_ITERATIONS);
  return { envelope, key, saltBase64 };
}

export async function decryptWithPassphrase(
  envelope: EncryptedEnvelope,
  passphrase: string
): Promise<{ plaintext: string; key: Uint8Array; saltBase64: string }> {
  const saltBytes = base64ToBytes(envelope.salt);
  const key = await deriveAesKey(passphrase, saltBytes, envelope.iterations);
  try {
    const plaintext = decryptTextWithKey(envelope, key);
    return { plaintext, key, saltBase64: envelope.salt };
  } catch (err) {
    key.fill(0);
    throw err;
  }
}

export async function encryptE2eeWorkspace(
  workspaceJson: string,
  passphrase: string
): Promise<{ envelope: E2eeWorkspaceEnvelope; key: Uint8Array; saltBase64: string }> {
  const { envelope, key, saltBase64 } = await encryptWithPassphrase(
    workspaceJson,
    passphrase
  );
  return {
    envelope: { ...envelope, e2ee: true },
    key,
    saltBase64,
  };
}

export function encryptE2eeWorkspaceWithKey(
  workspaceJson: string,
  key: Uint8Array,
  saltBase64: string
): E2eeWorkspaceEnvelope {
  return {
    ...encryptTextWithKey(workspaceJson, key, saltBase64, VAULT_PBKDF2_ITERATIONS),
    e2ee: true,
  };
}

export interface EncryptedExportEnvelope extends EncryptedEnvelope {
  app: 'InkPad';
  encryptedExport: true;
  originalFormat: string;
  originalFilename: string;
  originalMimeType: string;
  encoding: 'utf8' | 'base64';
}

export function encryptBytesWithKey(
  plainBytes: Uint8Array,
  key: Uint8Array
): { iv: Uint8Array; ciphertext: Uint8Array } {
  const iv = randomBytes(12);
  const cipher = gcm(key, iv);
  const ciphertext = cipher.encrypt(plainBytes);
  return { iv, ciphertext };
}

export function decryptBytesWithKey(
  ciphertext: Uint8Array,
  iv: Uint8Array,
  key: Uint8Array
): Uint8Array {
  const cipher = gcm(key, iv);
  return cipher.decrypt(ciphertext);
}

const LAN_BLOB_MAGIC = [0x49, 0x50, 0x42, 0x31] as const; // "IPB1"

export function encryptLanBlobBytes(
  plainBytes: Uint8Array,
  key: Uint8Array,
  saltBase64: string
): Uint8Array {
  const saltBytes = base64ToBytes(saltBase64);
  if (saltBytes.length !== 16) {
    throw new Error('Invalid LAN E2EE salt length');
  }
  const { iv, ciphertext } = encryptBytesWithKey(plainBytes, key);
  const out = new Uint8Array(4 + 16 + iv.length + ciphertext.length);
  out[0] = LAN_BLOB_MAGIC[0];
  out[1] = LAN_BLOB_MAGIC[1];
  out[2] = LAN_BLOB_MAGIC[2];
  out[3] = LAN_BLOB_MAGIC[3];
  out.set(saltBytes, 4);
  out.set(iv, 20);
  out.set(ciphertext, 32);
  return out;
}

export async function decryptLanBlobBytes(
  frameBytes: Uint8Array,
  cachedKey: { key: Uint8Array; saltBase64: string } | null,
  passphrase: string | null
): Promise<Uint8Array> {
  if (
    frameBytes.length < 48 ||
    frameBytes[0] !== LAN_BLOB_MAGIC[0] ||
    frameBytes[1] !== LAN_BLOB_MAGIC[1] ||
    frameBytes[2] !== LAN_BLOB_MAGIC[2] ||
    frameBytes[3] !== LAN_BLOB_MAGIC[3]
  ) {
    throw new Error('Invalid encrypted LAN attachment format');
  }
  const saltBytes = frameBytes.subarray(4, 20);
  const saltBase64 = bytesToBase64(saltBytes);
  const iv = frameBytes.subarray(20, 32);
  const ciphertext = frameBytes.subarray(32);

  if (cachedKey && cachedKey.saltBase64 === saltBase64) {
    return decryptBytesWithKey(ciphertext, iv, cachedKey.key);
  }
  if (!passphrase) {
    throw new Error('LAN passphrase required to decrypt attachment');
  }
  const derivedKey = await deriveAesKey(passphrase, saltBytes, VAULT_PBKDF2_ITERATIONS);
  try {
    return decryptBytesWithKey(ciphertext, iv, derivedKey);
  } finally {
    derivedKey.fill(0);
  }
}

export function isEncryptedExportEnvelope(
  value: unknown
): value is EncryptedExportEnvelope {
  if (!isEncryptedEnvelope(value)) return false;
  const obj = value as unknown as Record<string, unknown>;
  return (
    obj.app === 'InkPad' &&
    obj.encryptedExport === true &&
    typeof obj.originalFormat === 'string' &&
    typeof obj.originalFilename === 'string' &&
    typeof obj.originalMimeType === 'string' &&
    (obj.encoding === 'utf8' || obj.encoding === 'base64')
  );
}

export async function decryptEncryptedExport(
  envelope: EncryptedExportEnvelope,
  passphrase: string
): Promise<string> {
  try {
    const { plaintext, key } = await decryptWithPassphrase(envelope, passphrase);
    key.fill(0);
    return plaintext;
  } catch {
    throw new Error('Incorrect export password.');
  }
}

export function isHashedPasscode(value?: string | null): boolean {
  return typeof value === 'string' && value.startsWith(PIN_HASH_PREFIX);
}

export function hashPasscode(pin: string): string {
  const clean = pin.trim();
  if (!clean) return '';
  if (isHashedPasscode(clean)) return clean;
  const saltBytes = randomBytes(16);
  const derived = pbkdf2(sha256, clean, saltBytes, {
    c: PIN_PBKDF2_ITERATIONS,
    dkLen: 32,
  });
  return `${PIN_HASH_PREFIX}${PIN_PBKDF2_ITERATIONS}$${bytesToBase64(saltBytes)}$${bytesToBase64(derived)}`;
}

export function verifyPasscodeHash(pin: string, storedValue: string): boolean {
  if (!storedValue) return true;
  if (!pin) return false;
  if (!isHashedPasscode(storedValue)) {
    return pin === storedValue;
  }
  const parts = storedValue.split('$');
  if (parts.length !== 4) return false;
  const iterations = Number(parts[1]);
  if (!Number.isFinite(iterations) || iterations < 1000) return false;
  try {
    const saltBytes = base64ToBytes(parts[2]);
    const expectedBytes = base64ToBytes(parts[3]);
    if (saltBytes.length === 0 || expectedBytes.length === 0) return false;
    const derived = pbkdf2(sha256, pin, saltBytes, {
      c: iterations,
      dkLen: expectedBytes.length,
    });
    if (derived.length !== expectedBytes.length) return false;
    let diff = 0;
    for (let i = 0; i < derived.length; i++) {
      diff |= derived[i] ^ expectedBytes[i];
    }
    return diff === 0;
  } catch {
    return false;
  }
}

