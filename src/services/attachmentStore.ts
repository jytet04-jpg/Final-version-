import { Note, NoteAttachment, NoteBlock } from '../types/models';
import {
  bytesToBase64,
  decryptBytesWithKey,
  encryptBytesWithKey,
} from './cryptoService';
import {
  enqueueStorageWrite,
  idbBlobDelete,
  idbBlobGet,
  idbBlobKeys,
  idbBlobSet,
  isIndexedDbAvailable,
} from './indexedDbStorage';

export const INKPAD_BLOB_PREFIX = 'inkpad-blob://';
const BLOB_ID_REGEX = /^[a-zA-Z0-9_-]{8,128}$/;

interface StoredBlobRecord {
  v: 1;
  encrypted: boolean;
  mimeType: string;
  data: ArrayBuffer;
  iv?: Uint8Array;
}

type VaultKeyGetter = () => Uint8Array | null;
type LanBlobFetcher = (blobId: string) => Promise<{ mimeType: string; bytes: Uint8Array } | null>;

let vaultKeyGetter: VaultKeyGetter = () => null;
let lanBlobFetcher: LanBlobFetcher | null = null;

const MAX_MEMORY_CACHE_BYTES = 64 * 1024 * 1024;
const MAX_MEMORY_CACHE_ENTRIES = 40;
const MAX_SINGLE_CACHED_BLOB_BYTES = 16 * 1024 * 1024;

const memoryBlobCache = new Map<string, { mimeType: string; bytes: Uint8Array }>();
let memoryCacheBytes = 0;

function deleteMemoryCacheEntry(blobId: string): void {
  const existing = memoryBlobCache.get(blobId);
  if (!existing) return;
  memoryCacheBytes = Math.max(0, memoryCacheBytes - existing.bytes.byteLength);
  existing.bytes.fill(0);
  memoryBlobCache.delete(blobId);
}

function getMemoryCacheEntry(
  blobId: string
): { mimeType: string; bytes: Uint8Array } | undefined {
  const existing = memoryBlobCache.get(blobId);
  if (!existing) return undefined;
  // Refresh LRU order
  memoryBlobCache.delete(blobId);
  memoryBlobCache.set(blobId, existing);
  return existing;
}

function setMemoryCacheEntry(
  blobId: string,
  mimeType: string,
  bytes: Uint8Array
): void {
  deleteMemoryCacheEntry(blobId);
  if (bytes.byteLength > MAX_SINGLE_CACHED_BLOB_BYTES) {
    return;
  }
  while (
    memoryBlobCache.size >= MAX_MEMORY_CACHE_ENTRIES ||
    (memoryBlobCache.size > 0 && memoryCacheBytes + bytes.byteLength > MAX_MEMORY_CACHE_BYTES)
  ) {
    const oldestKey = memoryBlobCache.keys().next().value;
    if (!oldestKey) break;
    deleteMemoryCacheEntry(oldestKey);
  }
  const copy = bytes.slice();
  memoryBlobCache.set(blobId, { mimeType, bytes: copy });
  memoryCacheBytes += copy.byteLength;
}

export function configureAttachmentRuntime(opts: {
  getVaultKey?: VaultKeyGetter;
  fetchLanBlob?: LanBlobFetcher | null;
}): void {
  if (opts.getVaultKey) {
    vaultKeyGetter = opts.getVaultKey;
  }
  if (opts.fetchLanBlob !== undefined) {
    lanBlobFetcher = opts.fetchLanBlob;
  }
}

export function clearAttachmentMemoryCache(): void {
  for (const entry of memoryBlobCache.values()) {
    entry.bytes.fill(0);
  }
  memoryBlobCache.clear();
  memoryCacheBytes = 0;
}

export function isInkpadBlobUri(uri?: string | null): boolean {
  return typeof uri === 'string' && uri.startsWith(INKPAD_BLOB_PREFIX);
}

export function extractInkpadBlobId(uri?: string | null): string | null {
  if (typeof uri !== 'string' || !isInkpadBlobUri(uri)) return null;
  const id = uri.slice(INKPAD_BLOB_PREFIX.length).trim();
  return BLOB_ID_REGEX.test(id) ? id : null;
}

export function isSafeRenderableMediaUri(
  uri?: string | null,
  allowedPrefix?: 'image/' | 'audio/' | 'application/pdf'
): boolean {
  if (typeof uri !== 'string' || !uri.trim()) return false;
  if (isInkpadBlobUri(uri)) {
    return extractInkpadBlobId(uri) !== null;
  }
  if (uri.startsWith('blob:')) return true;
  if (!uri.startsWith('data:')) return false;
  if (!allowedPrefix) {
    const lower = uri.slice(0, 64).toLowerCase();
    return (
      !lower.startsWith('data:text/html') &&
      !lower.startsWith('data:image/svg+xml') &&
      !lower.startsWith('data:application/xhtml+xml')
    );
  }
  return uri.toLowerCase().startsWith(`data:${allowedPrefix}`);
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength
  ) as ArrayBuffer;
}

function generateBlobId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `blob_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

async function fileOrBlobToBytes(input: Blob | Uint8Array): Promise<Uint8Array> {
  if (input instanceof Uint8Array) return input;
  return new Uint8Array(await input.arrayBuffer());
}

export function dataUrlToBytes(
  dataUrl: string
): { mimeType: string; bytes: Uint8Array } | null {
  if (!dataUrl || !dataUrl.startsWith('data:')) return null;
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return null;
  const header = dataUrl.slice(5, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  const mimeType = header.split(';')[0] || 'application/octet-stream';
  const isBase64 = header.toLowerCase().includes(';base64');
  try {
    if (isBase64) {
      const binary = atob(body);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      return { mimeType, bytes };
    }
    return {
      mimeType,
      bytes: new TextEncoder().encode(decodeURIComponent(body)),
    };
  } catch {
    return null;
  }
}

const MAX_INLINE_DATA_FALLBACK_BYTES = 256 * 1024;

export async function saveAttachmentBlob(
  input: Blob | Uint8Array,
  mimeType: string,
  explicitId?: string
): Promise<string> {
  const bytes = await fileOrBlobToBytes(input);
  const cleanMime = (mimeType || 'application/octet-stream').trim();

  if (!isIndexedDbAvailable()) {
    if (bytes.byteLength > MAX_INLINE_DATA_FALLBACK_BYTES) {
      throw new Error(
        'Device attachment storage is unavailable for large files.'
      );
    }
    return `data:${cleanMime};base64,${bytesToBase64(bytes)}`;
  }

  const blobId = explicitId && BLOB_ID_REGEX.test(explicitId) ? explicitId : generateBlobId();
  const activeKey = vaultKeyGetter();
  let record: StoredBlobRecord;
  if (activeKey) {
    const { iv, ciphertext } = encryptBytesWithKey(bytes, activeKey);
    record = {
      v: 1,
      encrypted: true,
      mimeType: cleanMime,
      data: toArrayBuffer(ciphertext),
      iv,
    };
  } else {
    record = {
      v: 1,
      encrypted: false,
      mimeType: cleanMime,
      data: toArrayBuffer(bytes),
    };
  }

  try {
    await enqueueStorageWrite(() => idbBlobSet(blobId, record));
    setMemoryCacheEntry(blobId, cleanMime, bytes);
    return `${INKPAD_BLOB_PREFIX}${blobId}`;
  } catch {
    if (bytes.byteLength > MAX_INLINE_DATA_FALLBACK_BYTES) {
      throw new Error(
        'Failed to store attachment: device storage limit reached or unavailable.'
      );
    }
    return `data:${cleanMime};base64,${bytesToBase64(bytes)}`;
  }
}

export async function putRawAttachmentBytes(
  blobId: string,
  bytes: Uint8Array,
  mimeType: string
): Promise<void> {
  if (!BLOB_ID_REGEX.test(blobId)) return;
  const cleanMime = (mimeType || 'application/octet-stream').trim();
  setMemoryCacheEntry(blobId, cleanMime, bytes);
  if (!isIndexedDbAvailable()) return;

  const activeKey = vaultKeyGetter();
  const record: StoredBlobRecord = activeKey
    ? (() => {
        const { iv, ciphertext } = encryptBytesWithKey(bytes, activeKey);
        return {
          v: 1,
          encrypted: true,
          mimeType: cleanMime,
          data: toArrayBuffer(ciphertext),
          iv,
        };
      })()
    : {
        v: 1,
        encrypted: false,
        mimeType: cleanMime,
        data: toArrayBuffer(bytes),
      };

  await enqueueStorageWrite(() => idbBlobSet(blobId, record));
}

export async function loadAttachmentBytes(
  uriOrPath: string,
  fallbackMime = 'application/octet-stream',
  options?: { skipMemoryCache?: boolean }
): Promise<{ mimeType: string; bytes: Uint8Array } | null> {
  if (!uriOrPath) return null;
  if (uriOrPath.startsWith('data:')) {
    return dataUrlToBytes(uriOrPath);
  }
  const blobId = extractInkpadBlobId(uriOrPath);
  if (!blobId) return null;

  const cached = getMemoryCacheEntry(blobId);
  if (cached) {
    return { mimeType: cached.mimeType || fallbackMime, bytes: cached.bytes };
  }

  if (isIndexedDbAvailable()) {
    try {
      const record = await idbBlobGet<StoredBlobRecord>(blobId);
      if (record && record.data) {
        const rawBytes = new Uint8Array(record.data);
        if (record.encrypted) {
          const activeKey = vaultKeyGetter();
          if (!activeKey || !record.iv) {
            return null;
          }
          const plainBytes = decryptBytesWithKey(rawBytes, record.iv, activeKey);
          const resolvedMime = record.mimeType || fallbackMime;
          if (!options?.skipMemoryCache) {
            setMemoryCacheEntry(blobId, resolvedMime, plainBytes);
          }
          return { mimeType: resolvedMime, bytes: plainBytes };
        }
        const resolvedMime = record.mimeType || fallbackMime;
        if (!options?.skipMemoryCache) {
          setMemoryCacheEntry(blobId, resolvedMime, rawBytes);
        }
        return { mimeType: resolvedMime, bytes: rawBytes };
      }
    } catch {
      // Try LAN fetch fallback below
    }
  }

  if (lanBlobFetcher) {
    try {
      const fetched = await lanBlobFetcher(blobId);
      if (fetched) {
        if (options?.skipMemoryCache) {
          if (isIndexedDbAvailable()) {
            const cleanMime = (fetched.mimeType || fallbackMime || 'application/octet-stream').trim();
            const activeKey = vaultKeyGetter();
            const record: StoredBlobRecord = activeKey
              ? (() => {
                  const { iv, ciphertext } = encryptBytesWithKey(fetched.bytes, activeKey);
                  return {
                    v: 1,
                    encrypted: true,
                    mimeType: cleanMime,
                    data: toArrayBuffer(ciphertext),
                    iv,
                  };
                })()
              : {
                  v: 1,
                  encrypted: false,
                  mimeType: cleanMime,
                  data: toArrayBuffer(fetched.bytes),
                };
            await enqueueStorageWrite(() => idbBlobSet(blobId, record)).catch(() => undefined);
          }
        } else {
          await putRawAttachmentBytes(
            blobId,
            fetched.bytes,
            fetched.mimeType || fallbackMime
          ).catch(() => undefined);
        }
        return {
          mimeType: fetched.mimeType || fallbackMime,
          bytes: fetched.bytes,
        };
      }
    } catch {
      // Unable to fetch from LAN
    }
  }

  return null;
}

export async function loadAttachmentDataUrl(
  uriOrPath: string,
  fallbackMime = 'application/octet-stream',
  options?: { skipMemoryCache?: boolean }
): Promise<string | null> {
  if (!uriOrPath) return null;
  if (uriOrPath.startsWith('data:')) return uriOrPath;
  const loaded = await loadAttachmentBytes(uriOrPath, fallbackMime, options);
  if (!loaded) return null;
  return `data:${loaded.mimeType || fallbackMime};base64,${bytesToBase64(loaded.bytes)}`;
}

export async function rekeyStoredBlobs(
  oldKey: Uint8Array | null,
  newKey: Uint8Array | null
): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  await enqueueStorageWrite(async () => {
    const keys = await idbBlobKeys();
    const rekeyedKeys: string[] = [];

    try {
      for (const key of keys) {
        const record = await idbBlobGet<StoredBlobRecord>(key);
        if (!record || !record.data) continue;
        let plainBytes: Uint8Array;
        const storedBytes = new Uint8Array(record.data);
        if (record.encrypted) {
          if (!oldKey || !record.iv) continue;
          try {
            plainBytes = decryptBytesWithKey(storedBytes, record.iv, oldKey);
          } catch {
            continue;
          }
        } else {
          plainBytes = storedBytes;
        }

        if (newKey) {
          const { iv, ciphertext } = encryptBytesWithKey(plainBytes, newKey);
          await idbBlobSet<StoredBlobRecord>(key, {
            v: 1,
            encrypted: true,
            mimeType: record.mimeType || 'application/octet-stream',
            data: toArrayBuffer(ciphertext),
            iv,
          });
        } else {
          await idbBlobSet<StoredBlobRecord>(key, {
            v: 1,
            encrypted: false,
            mimeType: record.mimeType || 'application/octet-stream',
            data: toArrayBuffer(plainBytes),
          });
        }
        rekeyedKeys.push(key);
      }
    } catch (err) {
      for (let i = rekeyedKeys.length - 1; i >= 0; i--) {
        const key = rekeyedKeys[i];
        try {
          const record = await idbBlobGet<StoredBlobRecord>(key);
          if (!record || !record.data) continue;
          const storedBytes = new Uint8Array(record.data);
          let plainBytes: Uint8Array;
          if (record.encrypted) {
            if (!newKey || !record.iv) continue;
            plainBytes = decryptBytesWithKey(storedBytes, record.iv, newKey);
          } else {
            plainBytes = storedBytes;
          }

          if (oldKey) {
            const { iv, ciphertext } = encryptBytesWithKey(plainBytes, oldKey);
            await idbBlobSet<StoredBlobRecord>(key, {
              v: 1,
              encrypted: true,
              mimeType: record.mimeType || 'application/octet-stream',
              data: toArrayBuffer(ciphertext),
              iv,
            });
          } else {
            await idbBlobSet<StoredBlobRecord>(key, {
              v: 1,
              encrypted: false,
              mimeType: record.mimeType || 'application/octet-stream',
              data: toArrayBuffer(plainBytes),
            });
          }
        } catch {
          // Best-effort rollback per blob
        }
      }
      throw err;
    }
  });
}

function parseSketchEntries(raw?: string | null): string[] {
  if (!raw || !raw.trim()) return [];
  const trimmed = raw.trim();
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.filter((s): s is string => typeof s === 'string' && s.trim().length > 0);
      }
    } catch {
      // Fall back to single entry below
    }
  }
  return [trimmed];
}

function serializeSketchEntries(entries: string[]): string | null {
  if (entries.length === 0) return null;
  if (entries.length === 1) return entries[0];
  return JSON.stringify(entries);
}

export function collectReferencedBlobIds(
  notes: Note[],
  history?: Array<{
    attachmentsJson?: string | null;
    blocksJson?: string | null;
    sketchPath?: string | null;
  }>
): Set<string> {
  const ids = new Set<string>();
  const scanJsonAtts = (json?: string | null) => {
    if (!json || !json.includes(INKPAD_BLOB_PREFIX)) return;
    try {
      const parsed = JSON.parse(json);
      if (!Array.isArray(parsed)) return;
      for (const item of parsed) {
        const att = item as Partial<NoteAttachment> | null;
        const id = extractInkpadBlobId(att?.uriOrPath);
        if (id) ids.add(id);
      }
    } catch {
      // Ignore malformed JSON
    }
  };
  const scanJsonBlocks = (json?: string | null) => {
    if (!json || !json.includes(INKPAD_BLOB_PREFIX)) return;
    try {
      const parsed = JSON.parse(json);
      if (!Array.isArray(parsed)) return;
      for (const blk of parsed) {
        const block = blk as NoteBlock | null;
        if (block?.kind === 'ATTACHMENT') {
          const id = extractInkpadBlobId(block.attachment?.uriOrPath);
          if (id) ids.add(id);
        } else if (block?.kind === 'SKETCH') {
          const id = extractInkpadBlobId(block.dataUrl);
          if (id) ids.add(id);
        }
      }
    } catch {
      // Ignore malformed JSON
    }
  };
  const scanSketchPath = (raw?: string | null) => {
    if (!raw || !raw.includes(INKPAD_BLOB_PREFIX)) return;
    for (const entry of parseSketchEntries(raw)) {
      const id = extractInkpadBlobId(entry);
      if (id) ids.add(id);
    }
  };

  for (const n of notes) {
    scanJsonAtts(n.attachmentsJson);
    scanJsonBlocks(n.blocksJson);
    scanSketchPath(n.sketchPath);
    if (Array.isArray(n.sealedBlobIds)) {
      for (const rawId of n.sealedBlobIds) {
        if (typeof rawId === 'string' && BLOB_ID_REGEX.test(rawId)) {
          ids.add(rawId);
        }
      }
    }
  }
  if (history) {
    for (const h of history) {
      scanJsonAtts(h.attachmentsJson);
      scanJsonBlocks(h.blocksJson);
      scanSketchPath(h.sketchPath);
    }
  }
  return ids;
}

export async function pruneOrphanedBlobs(referencedIds: Set<string>): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  try {
    await enqueueStorageWrite(async () => {
      const keys = await idbBlobKeys();
      for (const key of keys) {
        if (!referencedIds.has(key)) {
          deleteMemoryCacheEntry(key);
          await idbBlobDelete(key).catch(() => undefined);
        }
      }
    });
  } catch {
    // Ignore cleanup failures
  }
}

const MIGRATION_INLINE_DATA_THRESHOLD = 48 * 1024;
const MIGRATION_SKETCH_DATA_THRESHOLD = 1024;

export async function migrateLargeDataAttachmentsInNote(note: Note): Promise<Note> {
  if (!isIndexedDbAvailable()) return note;

  let changed = false;
  const migratedByAttId = new Map<string, string>();
  const migratedByDataUrl = new Map<string, string>();

  const migrateAttachment = async (att: NoteAttachment): Promise<NoteAttachment> => {
    if (!att || typeof att.uriOrPath !== 'string') return att;
    if (att.id && migratedByAttId.has(att.id)) {
      changed = true;
      return { ...att, uriOrPath: migratedByAttId.get(att.id)! };
    }
    if (migratedByDataUrl.has(att.uriOrPath)) {
      changed = true;
      const uri = migratedByDataUrl.get(att.uriOrPath)!;
      if (att.id) migratedByAttId.set(att.id, uri);
      return { ...att, uriOrPath: uri };
    }
    if (
      att.uriOrPath.startsWith('data:') &&
      att.uriOrPath.length > MIGRATION_INLINE_DATA_THRESHOLD
    ) {
      const parsed = dataUrlToBytes(att.uriOrPath);
      if (parsed) {
        const blobUri = await saveAttachmentBlob(
          parsed.bytes,
          att.mimeType || parsed.mimeType
        );
        if (isInkpadBlobUri(blobUri)) {
          changed = true;
          migratedByDataUrl.set(att.uriOrPath, blobUri);
          if (att.id) migratedByAttId.set(att.id, blobUri);
          return { ...att, uriOrPath: blobUri };
        }
      }
    }
    return att;
  };

  const migrateSketchUrl = async (dataUrl: string): Promise<string> => {
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) return dataUrl;
    if (dataUrl.length <= MIGRATION_SKETCH_DATA_THRESHOLD) return dataUrl;
    if (migratedByDataUrl.has(dataUrl)) {
      changed = true;
      return migratedByDataUrl.get(dataUrl)!;
    }
    const parsed = dataUrlToBytes(dataUrl);
    if (parsed) {
      const blobUri = await saveAttachmentBlob(
        parsed.bytes,
        parsed.mimeType || 'image/png'
      );
      if (isInkpadBlobUri(blobUri)) {
        changed = true;
        migratedByDataUrl.set(dataUrl, blobUri);
        return blobUri;
      }
    }
    return dataUrl;
  };

  let nextAttachmentsJson = note.attachmentsJson;
  if (note.attachmentsJson && note.attachmentsJson.includes('data:')) {
    try {
      const parsed = JSON.parse(note.attachmentsJson);
      if (Array.isArray(parsed)) {
        const nextList = await Promise.all(
          parsed.map((item) =>
            item && typeof item === 'object'
              ? migrateAttachment(item as NoteAttachment)
              : item
          )
        );
        if (changed) {
          nextAttachmentsJson = JSON.stringify(nextList);
        }
      }
    } catch {
      // Ignore parse error
    }
  }

  let nextSketchPath = note.sketchPath;
  if (note.sketchPath && note.sketchPath.includes('data:')) {
    const entries = parseSketchEntries(note.sketchPath);
    if (entries.length > 0) {
      let sketchChanged = false;
      const nextEntries = await Promise.all(
        entries.map(async (entry) => {
          const updated = await migrateSketchUrl(entry);
          if (updated !== entry) sketchChanged = true;
          return updated;
        })
      );
      if (sketchChanged) {
        changed = true;
        nextSketchPath = serializeSketchEntries(nextEntries);
      }
    }
  }

  let nextBlocksJson = note.blocksJson ?? null;
  if (note.blocksJson && note.blocksJson.includes('data:')) {
    try {
      const parsed = JSON.parse(note.blocksJson);
      if (Array.isArray(parsed)) {
        let blocksChanged = false;
        const nextBlocks = await Promise.all(
          parsed.map(async (blk) => {
            if (!blk || typeof blk !== 'object') return blk;
            const block = blk as NoteBlock;
            if (block.kind === 'ATTACHMENT') {
              const updatedAtt = await migrateAttachment(block.attachment);
              if (updatedAtt !== block.attachment) {
                blocksChanged = true;
                return { ...block, attachment: updatedAtt };
              }
            } else if (block.kind === 'SKETCH') {
              const updatedUrl = await migrateSketchUrl(block.dataUrl);
              if (updatedUrl !== block.dataUrl) {
                blocksChanged = true;
                return { ...block, dataUrl: updatedUrl };
              }
            }
            return blk;
          })
        );
        if (blocksChanged) {
          changed = true;
          nextBlocksJson = JSON.stringify(nextBlocks);
        }
      }
    } catch {
      // Ignore parse error
    }
  }

  if (!changed) return note;
  return {
    ...note,
    attachmentsJson: nextAttachmentsJson,
    sketchPath: nextSketchPath,
    blocksJson: nextBlocksJson,
  };
}

export async function hydrateSingleNoteForExport(note: Note): Promise<Note> {
  let changed = false;
  const cache = new Map<string, string>();

  const resolveBlobDataUrl = async (
    uriOrPath: string,
    fallbackMime = 'application/octet-stream'
  ): Promise<string | null> => {
    if (!isInkpadBlobUri(uriOrPath)) return null;
    const existing = cache.get(uriOrPath);
    if (existing) return existing;
    const dataUrl = await loadAttachmentDataUrl(uriOrPath, fallbackMime, {
      skipMemoryCache: true,
    });
    if (dataUrl) {
      cache.set(uriOrPath, dataUrl);
      return dataUrl;
    }
    return null;
  };

  const resolveAtt = async (att: NoteAttachment): Promise<NoteAttachment> => {
    if (!att || !isInkpadBlobUri(att.uriOrPath)) return att;
    const dataUrl = await resolveBlobDataUrl(att.uriOrPath, att.mimeType);
    if (dataUrl) {
      changed = true;
      return { ...att, uriOrPath: dataUrl };
    }
    return att;
  };

  let nextAttachmentsJson = note.attachmentsJson;
  if (note.attachmentsJson && note.attachmentsJson.includes(INKPAD_BLOB_PREFIX)) {
    try {
      const parsed = JSON.parse(note.attachmentsJson);
      if (Array.isArray(parsed)) {
        const hydrated = await Promise.all(
          parsed.map((item) =>
            item && typeof item === 'object'
              ? resolveAtt(item as NoteAttachment)
              : item
          )
        );
        nextAttachmentsJson = JSON.stringify(hydrated);
      }
    } catch {
      // Ignore parse error
    }
  }

  let nextSketchPath = note.sketchPath;
  if (note.sketchPath && note.sketchPath.includes(INKPAD_BLOB_PREFIX)) {
    const entries = parseSketchEntries(note.sketchPath);
    if (entries.length > 0) {
      let sketchChanged = false;
      const hydratedEntries = await Promise.all(
        entries.map(async (entry) => {
          const dataUrl = await resolveBlobDataUrl(entry, 'image/png');
          if (dataUrl) {
            sketchChanged = true;
            return dataUrl;
          }
          return entry;
        })
      );
      if (sketchChanged) {
        changed = true;
        nextSketchPath = serializeSketchEntries(hydratedEntries);
      }
    }
  }

  let nextBlocksJson = note.blocksJson ?? null;
  if (note.blocksJson && note.blocksJson.includes(INKPAD_BLOB_PREFIX)) {
    try {
      const parsed = JSON.parse(note.blocksJson);
      if (Array.isArray(parsed)) {
        const hydrated = await Promise.all(
          parsed.map(async (blk) => {
            if (!blk || typeof blk !== 'object') return blk;
            const block = blk as NoteBlock;
            if (block.kind === 'ATTACHMENT') {
              const updatedAtt = await resolveAtt(block.attachment);
              return updatedAtt !== block.attachment
                ? { ...block, attachment: updatedAtt }
                : blk;
            }
            if (block.kind === 'SKETCH' && isInkpadBlobUri(block.dataUrl)) {
              const dataUrl = await resolveBlobDataUrl(block.dataUrl, 'image/png');
              if (dataUrl) {
                changed = true;
                return { ...block, dataUrl };
              }
            }
            return blk;
          })
        );
        nextBlocksJson = JSON.stringify(hydrated);
      }
    } catch {
      // Ignore parse error
    }
  }

  return changed
    ? {
        ...note,
        attachmentsJson: nextAttachmentsJson,
        sketchPath: nextSketchPath,
        blocksJson: nextBlocksJson,
      }
    : note;
}

export async function hydrateNotesForExport(notes: Note[]): Promise<Note[]> {
  const result: Note[] = [];
  for (const note of notes) {
    result.push(await hydrateSingleNoteForExport(note));
  }
  return result;
}
