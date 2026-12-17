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

export function deriveAesKeySync(
  passphrase: string,
  saltBytes: Uint8Array,
  iterations = VAULT_PBKDF2_ITERATIONS
): Uint8Array {
  return pbkdf2(sha256, passphrase, saltBytes, {
    c: iterations,
    dkLen: 32,
  });
}

export function deriveAesKeySync(
  passphrase: string,
  saltBytes: Uint8Array,
  iterations = VAULT_PBKDF2_ITERATIONS
): Uint8Array {
  return pbkdf2(sha256, passphrase, saltBytes, {
    c: iterations,
    dkLen: 32,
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

const CHUNKED_EXPORT_MAGIC = [0x49, 0x50, 0x45, 0x4e, 0x43, 0x32] as const; // "IPENC2"
const EXPORT_ENCRYPT_CHUNK_BYTES = 2 * 1024 * 1024;
const MAX_CHUNKED_HEADER_BYTES = 1024 * 1024;

export interface ChunkedExportHeader {
  v: 2;
  app: 'InkPad';
  alg: 'AES-256-GCM';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  chunkSize: number;
  chunkCount: number;
  originalFormat: string;
  originalFilename: string;
  originalMimeType: string;
}

function buildChunkedAad(headerBytes: Uint8Array, chunkIndex: number): Uint8Array {
  const aad = new Uint8Array(headerBytes.length + 4);
  aad.set(headerBytes, 0);
  const view = new DataView(aad.buffer, aad.byteOffset, aad.byteLength);
  view.setUint32(headerBytes.length, chunkIndex, false);
  return aad;
}

export async function encryptExportBlobChunked(
  blob: Blob,
  passphrase: string,
  meta: {
    originalFormat: string;
    originalFilename: string;
    originalMimeType: string;
  }
): Promise<Blob> {
  const saltBytes = randomBytes(16);
  const saltBase64 = bytesToBase64(saltBytes);
  const key = await deriveAesKey(passphrase, saltBytes, VAULT_PBKDF2_ITERATIONS);
  const chunkCount = Math.max(1, Math.ceil(blob.size / EXPORT_ENCRYPT_CHUNK_BYTES));
  const header: ChunkedExportHeader = {
    v: 2,
    app: 'InkPad',
    alg: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations: VAULT_PBKDF2_ITERATIONS,
    salt: saltBase64,
    chunkSize: EXPORT_ENCRYPT_CHUNK_BYTES,
    chunkCount,
    originalFormat: meta.originalFormat,
    originalFilename: meta.originalFilename,
    originalMimeType: meta.originalMimeType,
  };
  const headerBytes = textEncoder.encode(JSON.stringify(header));
  const prefix = new Uint8Array(10);
  prefix.set(CHUNKED_EXPORT_MAGIC, 0);
  new DataView(prefix.buffer).setUint32(6, headerBytes.length, false);

  const blobParts: BlobPart[] = [
    prefix,
    headerBytes.buffer.slice(
      headerBytes.byteOffset,
      headerBytes.byteOffset + headerBytes.byteLength
    ) as ArrayBuffer,
  ];

  try {
    if (blob.size === 0) {
      const iv = randomBytes(12);
      const cipher = gcm(key, iv, buildChunkedAad(headerBytes, 0));
      const encrypted = cipher.encrypt(new Uint8Array(0));
      const frameMeta = new Uint8Array(16);
      new DataView(frameMeta.buffer).setUint32(0, encrypted.length, false);
      frameMeta.set(iv, 4);
      blobParts.push(frameMeta);
      blobParts.push(
        encrypted.buffer.slice(
          encrypted.byteOffset,
          encrypted.byteOffset + encrypted.byteLength
        ) as ArrayBuffer
      );
    } else {
      let chunkIndex = 0;
      for (let offset = 0; offset < blob.size; offset += EXPORT_ENCRYPT_CHUNK_BYTES) {
        const plainChunk = new Uint8Array(
          await blob.slice(offset, offset + EXPORT_ENCRYPT_CHUNK_BYTES).arrayBuffer()
        );
        const iv = randomBytes(12);
        const cipher = gcm(key, iv, buildChunkedAad(headerBytes, chunkIndex));
        const encrypted = cipher.encrypt(plainChunk);
        const frameMeta = new Uint8Array(16);
        new DataView(frameMeta.buffer).setUint32(0, encrypted.length, false);
        frameMeta.set(iv, 4);
        blobParts.push(frameMeta);
        blobParts.push(
          encrypted.buffer.slice(
            encrypted.byteOffset,
            encrypted.byteOffset + encrypted.byteLength
          ) as ArrayBuffer
        );
        chunkIndex++;
      }
    }
    return new Blob(blobParts, { type: 'application/octet-stream' });
  } finally {
    key.fill(0);
  }
}

export async function inspectChunkedExportHeader(
  file: Blob
): Promise<{ header: ChunkedExportHeader; dataOffset: number; headerBytes: Uint8Array } | null> {
  if (file.size < 10) return null;
  const prefix = new Uint8Array(await file.slice(0, 10).arrayBuffer());
  for (let i = 0; i < CHUNKED_EXPORT_MAGIC.length; i++) {
    if (prefix[i] !== CHUNKED_EXPORT_MAGIC[i]) return null;
  }
  const headerLen = new DataView(prefix.buffer, prefix.byteOffset, prefix.byteLength).getUint32(
    6,
    false
  );
  if (headerLen === 0 || headerLen > MAX_CHUNKED_HEADER_BYTES || 10 + headerLen > file.size) {
    throw new Error('Corrupted encrypted export header.');
  }
  const headerBytes = new Uint8Array(await file.slice(10, 10 + headerLen).arrayBuffer());
  let parsed: unknown;
  try {
    parsed = JSON.parse(textDecoder.decode(headerBytes));
  } catch {
    throw new Error('Corrupted encrypted export header.');
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid encrypted export header.');
  }
  const obj = parsed as Record<string, unknown>;
  if (
    obj.v !== 2 ||
    obj.app !== 'InkPad' ||
    obj.alg !== 'AES-256-GCM' ||
    obj.kdf !== 'PBKDF2-SHA256' ||
    typeof obj.iterations !== 'number' ||
    !Number.isFinite(obj.iterations) ||
    obj.iterations < 10000 ||
    typeof obj.salt !== 'string' ||
    !obj.salt ||
    typeof obj.chunkCount !== 'number' ||
    !Number.isInteger(obj.chunkCount) ||
    obj.chunkCount < 1 ||
    typeof obj.originalFormat !== 'string' ||
    typeof obj.originalFilename !== 'string' ||
    typeof obj.originalMimeType !== 'string'
  ) {
    throw new Error('Unsupported encrypted export header.');
  }
  return {
    header: parsed as ChunkedExportHeader,
    dataOffset: 10 + headerLen,
    headerBytes,
  };
}

export async function decryptExportBlobChunked(
  file: Blob,
  passphrase: string
): Promise<{ blob: Blob; header: ChunkedExportHeader }> {
  const inspected = await inspectChunkedExportHeader(file);
  if (!inspected) {
    throw new Error('Not a chunked InkPad encrypted export.');
  }
  const { header, dataOffset, headerBytes } = inspected;
  const saltBytes = base64ToBytes(header.salt);
  const key = await deriveAesKey(passphrase, saltBytes, header.iterations);
  const decryptedParts: BlobPart[] = [];
  let offset = dataOffset;

  try {
    for (let i = 0; i < header.chunkCount; i++) {
      if (offset + 16 > file.size) {
        throw new Error('Encrypted file is truncated or corrupted.');
      }
      const frameMeta = new Uint8Array(await file.slice(offset, offset + 16).arrayBuffer());
      const cipherLen = new DataView(
        frameMeta.buffer,
        frameMeta.byteOffset,
        frameMeta.byteLength
      ).getUint32(0, false);
      const iv = frameMeta.subarray(4, 16);
      if (cipherLen < 16 || cipherLen > EXPORT_ENCRYPT_CHUNK_BYTES + 1024 || offset + 16 + cipherLen > file.size) {
        throw new Error('Encrypted file chunk is corrupted.');
      }
      const cipherBytes = new Uint8Array(
        await file.slice(offset + 16, offset + 16 + cipherLen).arrayBuffer()
      );
      let plainChunk: Uint8Array;
      try {
        const cipher = gcm(key, iv, buildChunkedAad(headerBytes, i));
        plainChunk = cipher.decrypt(cipherBytes);
      } catch {
        throw new Error('Incorrect export password.');
      }
      decryptedParts.push(
        plainChunk.buffer.slice(
          plainChunk.byteOffset,
          plainChunk.byteOffset + plainChunk.byteLength
        ) as ArrayBuffer
      );
      offset += 16 + cipherLen;
    }

    if (offset !== file.size) {
      throw new Error('Encrypted file contains unexpected trailing data.');
    }

    return {
      blob: new Blob(decryptedParts, {
        type: header.originalMimeType || 'application/octet-stream',
      }),
      header,
    };
  } finally {
    key.fill(0);
  }
}
