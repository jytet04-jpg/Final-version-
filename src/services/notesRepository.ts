import {
  AppSettings,
  DeleteNotebookAction,
  DeletionTombstones,
  Note,
  NoteAttachment,
  NoteBlock,
  Notebook,
  NoteHistory,
  NoteSortOrder,
  PendingNotebookOp,
  Tag,
} from '../types/models';
import { collectReferencedBlobIds } from './attachmentStore';
import {
  base64ToBytes,
  bytesToBase64,
  decryptTextWithKey,
  decryptWithPassphrase,
  deriveAesKey,
  deriveAesKeySync,
  EncryptedEnvelope,
  encryptTextWithKey,
  encryptWithPassphrase,
  hashPasscode,
  isEncryptedEnvelope,
  isHashedPasscode,
  PIN_PBKDF2_ITERATIONS,
  VAULT_PBKDF2_ITERATIONS,
} from './cryptoService';
import {
  enqueueStorageWrite,
  idbDelete,
  idbGet,
  idbSet,
  idbSetMany,
  isIndexedDbAvailable,
  tryIdbSetSync,
} from './indexedDbStorage';
import { randomBytes } from '@noble/ciphers/utils.js';

const DB_STORAGE_KEY = 'ls_notes_database_v1';
const PLAIN_DB_SEQ_KEY = 'ls_notes_plain_seq_v1';
const PLAIN_DB_SHADOW_KEY = 'ls_notes_plain_shadow_v1';
const ENCRYPTED_VAULT_KEY = 'ls_notes_encrypted_vault_v1';
const VAULT_SEQ_KEY = 'ls_notes_vault_seq_v1';
const ENCRYPTED_VAULT_SHADOW_KEY = 'ls_notes_vault_shadow_v1';
const ENCRYPTED_VAULT_FLAG_KEY = 'ls_notes_vault_encrypted_flag_v1';
const PLAIN_OPT_OUT_KEY = 'ls_notes_plain_opt_out_v1';
const SETTINGS_STORAGE_KEY = 'ls_notes_settings_v1';
const DISPLAY_THEME_KEY = 'ls_notes_display_theme_v1';
export const MINDMAP_OFFSETS_STORAGE_KEY = 'ls_notes_mindmap_offsets_v1';
export const MINDMAP_NAV_MODE_STORAGE_KEY = 'ls_notes_mindmap_nav_mode_v1';
export const MINDMAP_HIDDEN_FOLDERS_STORAGE_KEY = 'ls_notes_mindmap_hidden_folders_v1';

const MAX_HISTORY_DATA_URI_LENGTH = 16_384;
const MAX_HISTORY_PER_NOTE = 25;
const MAX_SYNC_SHADOW_CHARS = 2_500_000;
const TOMBSTONE_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
let lastPersistSeq = 0;

function nextPersistSeq(): number {
  const now = Date.now();
  lastPersistSeq = Math.max(now, lastPersistSeq + 1);
  return lastPersistSeq;
}

function observePersistSeq(seq: unknown): void {
  if (typeof seq === 'number' && Number.isFinite(seq) && seq > lastPersistSeq) {
    lastPersistSeq = seq;
  }
}

export interface MindMapPrefs {
  offsets: Record<string, { dx: number; dy: number }>;
  hiddenFolders: string[];
  navMode: boolean;
}

export interface StorageWriteResult {
  ok: boolean;
  quotaExceeded?: boolean;
  error?: string;
}

export interface StorageBootstrapResult {
  vaultEncrypted: boolean;
  plainOptOut: boolean;
  initialDb: DatabaseState;
  settings: AppSettings;
  mindMapPrefs: MindMapPrefs;
  usingIndexedDb: boolean;
}

export interface DatabaseState {
  notes: Note[];
  notebooks: Notebook[];
  tags: Tag[];
  history: NoteHistory[];
  nextId: number;
  privateSafePasscode?: string;
  pendingNotebookOps?: PendingNotebookOp[];
  tombstones?: DeletionTombstones;
}

export const DEFAULT_SETTINGS: AppSettings = {
  themeMode: 'SYSTEM',
  accentColorHex: '#7C4DFF',
  defaultNoteColorMode: 'RANDOM',
  chosenDefaultColorHex: '#FFFFFF',
  timeDisplayMode: 'SHOW_BOTH',
  defaultNoteViewMode: 'GRID',
  defaultEditorMode: 'BASIC',
  editorFontFamily: 'Roboto',
  editorFontSizeSp: 16,
  spellCheckEnabled: true,
  autoSaveSeconds: 2,
  privateSafePasscode: '',
  autoLockMinutes: 1,
  vaultAutoLockMinutes: 15,
  trashRetentionDays: 30,
};

function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const obj = err as { name?: string; code?: number; message?: string };
  return (
    obj.name === 'QuotaExceededError' ||
    obj.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    obj.code === 22 ||
    obj.code === 1014 ||
    (typeof obj.message === 'string' && obj.message.toLowerCase().includes('quota'))
  );
}

export function createEmptyDatabaseState(): DatabaseState {
  return {
    notes: [],
    notebooks: [],
    tags: [],
    history: [],
    nextId: 1,
  };
}

export const DEFAULT_MINDMAP_PREFS: MindMapPrefs = {
  offsets: {},
  hiddenFolders: [],
  navMode: false,
};

export function normalizeTombstones(raw: unknown): DeletionTombstones | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Partial<DeletionTombstones>;
  const cutoff = Date.now() - TOMBSTONE_RETENTION_MS;
  const cleanRecord = (
    input: unknown,
    normalizeKey?: (k: string) => string
  ): Record<string, number> => {
    const out: Record<string, number> = {};
    if (!input || typeof input !== 'object') return out;
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isFinite(v) && v >= cutoff) {
        const key = normalizeKey ? normalizeKey(k) : k;
        if (key) {
          out[key] = Math.max(out[key] || 0, v);
        }
      }
    }
    return out;
  };
  const notes = cleanRecord(obj.notes);
  const notebooks = cleanRecord(obj.notebooks);
  const tags = cleanRecord(obj.tags, (k) => k.trim().toLowerCase());
  if (
    Object.keys(notes).length === 0 &&
    Object.keys(notebooks).length === 0 &&
    Object.keys(tags).length === 0
  ) {
    return undefined;
  }
  return { notes, notebooks, tags };
}

export function withRecordedTombstones(
  tombstones: DeletionTombstones | undefined,
  additions: {
    noteIds?: number[];
    notebookIds?: number[];
    tagNames?: string[];
  },
  timestamp = Date.now()
): DeletionTombstones | undefined {
  const base = normalizeTombstones(tombstones) || {
    notes: {},
    notebooks: {},
    tags: {},
  };
  const notes = { ...base.notes };
  const notebooks = { ...base.notebooks };
  const tags = { ...base.tags };

  if (additions.noteIds) {
    for (const id of additions.noteIds) {
      if (typeof id === 'number' && id > 0) {
        const key = String(id);
        notes[key] = Math.max(notes[key] || 0, timestamp);
      }
    }
  }
  if (additions.notebookIds) {
    for (const id of additions.notebookIds) {
      if (typeof id === 'number' && id > 0) {
        const key = String(id);
        notebooks[key] = Math.max(notebooks[key] || 0, timestamp);
      }
    }
  }
  if (additions.tagNames) {
    for (const name of additions.tagNames) {
      const clean = (name || '').trim().toLowerCase();
      if (clean) {
        tags[clean] = Math.max(tags[clean] || 0, timestamp);
      }
    }
  }
  return normalizeTombstones({ notes, notebooks, tags });
}

function normalizeParsedDatabaseState(parsed: unknown): DatabaseState {
  if (!parsed || typeof parsed !== 'object') {
    return createEmptyDatabaseState();
  }
  const candidate = parsed as Partial<DatabaseState>;
  const rawPasscode =
    typeof candidate.privateSafePasscode === 'string'
      ? candidate.privateSafePasscode.trim()
      : undefined;
  const normalizedPasscode =
    rawPasscode && rawPasscode.length > 0
      ? isHashedPasscode(rawPasscode)
        ? rawPasscode
        : hashPasscode(rawPasscode)
      : undefined;
  const pendingNotebookOps = Array.isArray(candidate.pendingNotebookOps)
    ? candidate.pendingNotebookOps.filter(
        (op): op is PendingNotebookOp =>
          Boolean(
            op &&
              typeof op === 'object' &&
              typeof op.notebookId === 'number' &&
              typeof op.action === 'string' &&
              typeof op.timestamp === 'number'
          )
      )
    : [];
  const tombstones = normalizeTombstones(candidate.tombstones);
  return {
    notes: Array.isArray(candidate.notes) ? candidate.notes : [],
    notebooks: Array.isArray(candidate.notebooks) ? candidate.notebooks : [],
    tags: Array.isArray(candidate.tags) ? candidate.tags : [],
    history: Array.isArray(candidate.history) ? candidate.history : [],
    nextId: typeof candidate.nextId === 'number' ? candidate.nextId : 1,
    ...(normalizedPasscode ? { privateSafePasscode: normalizedPasscode } : {}),
    ...(pendingNotebookOps.length > 0 ? { pendingNotebookOps } : {}),
    ...(tombstones ? { tombstones } : {}),
  };
}

function normalizeMindMapPrefs(raw: unknown): MindMapPrefs {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_MINDMAP_PREFS };
  }
  const obj = raw as Partial<MindMapPrefs>;
  const offsets: Record<string, { dx: number; dy: number }> = {};
  if (obj.offsets && typeof obj.offsets === 'object') {
    for (const [k, v] of Object.entries(obj.offsets)) {
      if (
        v &&
        typeof v === 'object' &&
        typeof (v as { dx?: unknown }).dx === 'number' &&
        typeof (v as { dy?: unknown }).dy === 'number'
      ) {
        offsets[k] = {
          dx: (v as { dx: number }).dx,
          dy: (v as { dy: number }).dy,
        };
      }
    }
  }
  const hiddenFolders = Array.isArray(obj.hiddenFolders)
    ? obj.hiddenFolders.filter((item): item is string => typeof item === 'string')
    : [];
  return {
    offsets,
    hiddenFolders,
    navMode: Boolean(obj.navMode),
  };
}

export function loadPlainMindMapPrefs(): MindMapPrefs {
  const result: MindMapPrefs = { offsets: {}, hiddenFolders: [], navMode: false };
  try {
    const rawOffsets = localStorage.getItem(MINDMAP_OFFSETS_STORAGE_KEY);
    if (rawOffsets) {
      const parsed = JSON.parse(rawOffsets);
      if (parsed && typeof parsed === 'object') {
        result.offsets = normalizeMindMapPrefs({ offsets: parsed }).offsets;
      }
    }
  } catch {
    // Ignore parse error
  }
  try {
    const rawHidden = localStorage.getItem(MINDMAP_HIDDEN_FOLDERS_STORAGE_KEY);
    if (rawHidden) {
      const parsed = JSON.parse(rawHidden);
      if (Array.isArray(parsed)) {
        result.hiddenFolders = parsed.filter(
          (item): item is string => typeof item === 'string'
        );
      }
    }
  } catch {
    // Ignore parse error
  }
  try {
    result.navMode = localStorage.getItem(MINDMAP_NAV_MODE_STORAGE_KEY) === 'true';
  } catch {
    // Ignore
  }
  return result;
}

export function savePlainMindMapPrefs(prefs: MindMapPrefs): void {
  if (hasEncryptedVault()) return;
  const normalized = normalizeMindMapPrefs(prefs);
  try {
    localStorage.setItem(MINDMAP_OFFSETS_STORAGE_KEY, JSON.stringify(normalized.offsets));
    localStorage.setItem(
      MINDMAP_HIDDEN_FOLDERS_STORAGE_KEY,
      JSON.stringify(normalized.hiddenFolders)
    );
    localStorage.setItem(
      MINDMAP_NAV_MODE_STORAGE_KEY,
      normalized.navMode ? 'true' : 'false'
    );
  } catch {
    // Ignore quota errors
  }
}

export function clearPlainMindMapPrefs(): void {
  removeLegacyLocalKeys([
    MINDMAP_OFFSETS_STORAGE_KEY,
    MINDMAP_HIDDEN_FOLDERS_STORAGE_KEY,
    MINDMAP_NAV_MODE_STORAGE_KEY,
  ]);
}

export function saveDisplayThemePref(settings: Pick<AppSettings, 'themeMode' | 'accentColorHex'>): void {
  try {
    localStorage.setItem(
      DISPLAY_THEME_KEY,
      JSON.stringify({
        themeMode: settings.themeMode,
        accentColorHex: settings.accentColorHex,
      })
    );
  } catch {
    // Ignore quota issues
  }
}

function loadDisplayThemeFallback(): AppSettings {
  try {
    const raw = localStorage.getItem(DISPLAY_THEME_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppSettings>;
      return {
        ...DEFAULT_SETTINGS,
        ...(parsed.themeMode ? { themeMode: parsed.themeMode } : {}),
        ...(parsed.accentColorHex ? { accentColorHex: parsed.accentColorHex } : {}),
      };
    }
  } catch {
    // Fallback
  }
  return DEFAULT_SETTINGS;
}

async function scrubPlaintextIndexedDbKeys(): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  await Promise.allSettled([
    idbDelete(SETTINGS_STORAGE_KEY),
    idbDelete(DB_STORAGE_KEY),
    idbDelete(PLAIN_DB_SEQ_KEY),
    idbDelete(PLAIN_OPT_OUT_KEY),
  ]);
}

function scrubPlaintextStorageSync(
  themePrefs?: Pick<AppSettings, 'themeMode' | 'accentColorHex'>
): void {
  if (themePrefs) {
    saveDisplayThemePref(themePrefs);
  }
  removeLegacyLocalKeys([
    SETTINGS_STORAGE_KEY,
    DB_STORAGE_KEY,
    PLAIN_DB_SHADOW_KEY,
    PLAIN_OPT_OUT_KEY,
  ]);
  clearPlainMindMapPrefs();
}

function scrubPlaintextSecretsForEncryptedVault(settings?: AppSettings): void {
  scrubPlaintextStorageSync(settings);
  if (isIndexedDbAvailable()) {
    void enqueueStorageWrite(scrubPlaintextIndexedDbKeys);
  }
}

export async function clearPlaintextStorageOnLockAsync(
  themePrefs?: Pick<AppSettings, 'themeMode' | 'accentColorHex'>
): Promise<void> {
  scrubPlaintextStorageSync(themePrefs);
  if (isIndexedDbAvailable()) {
    await enqueueStorageWrite(scrubPlaintextIndexedDbKeys);
  }
}

function normalizeSettingsRecord(rawObj: Partial<AppSettings> | null | undefined): {
  settings: AppSettings;
  migrated: boolean;
} {
  const merged: AppSettings = {
    ...DEFAULT_SETTINGS,
    ...(rawObj || {}),
  };
  if (merged.privateSafePasscode && !isHashedPasscode(merged.privateSafePasscode)) {
    return {
      settings: {
        ...merged,
        privateSafePasscode: hashPasscode(merged.privateSafePasscode),
      },
      migrated: true,
    };
  }
  return { settings: merged, migrated: false };
}

function removeLegacyLocalKeys(keys: string[]): void {
  try {
    for (const key of keys) {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore localStorage cleanup issues
  }
}

function setEncryptedVaultFlag(enabled: boolean): void {
  try {
    if (enabled) {
      localStorage.setItem(ENCRYPTED_VAULT_FLAG_KEY, '1');
    } else {
      localStorage.removeItem(ENCRYPTED_VAULT_FLAG_KEY);
    }
  } catch {
    // Ignore localStorage flag failures
  }
}

export function hasEncryptedVault(): boolean {
  try {
    if (localStorage.getItem(ENCRYPTED_VAULT_FLAG_KEY) === '1') {
      return true;
    }
    const raw = localStorage.getItem(ENCRYPTED_VAULT_KEY);
    if (!raw) return false;
    return isEncryptedEnvelope(JSON.parse(raw));
  } catch {
    return false;
  }
}

export function isPlainOptOutSet(): boolean {
  try {
    return localStorage.getItem(PLAIN_OPT_OUT_KEY) === '1';
  } catch {
    return false;
  }
}

export function setPlainOptOut(value: boolean): void {
  try {
    if (value) {
      localStorage.setItem(PLAIN_OPT_OUT_KEY, '1');
    } else {
      localStorage.removeItem(PLAIN_OPT_OUT_KEY);
    }
  } catch {
    // Ignore storage issues safely
  }
  if (isIndexedDbAvailable()) {
    void enqueueStorageWrite(async () => {
      try {
        if (value) {
          await idbSet(PLAIN_OPT_OUT_KEY, '1');
        } else {
          await idbDelete(PLAIN_OPT_OUT_KEY);
        }
      } catch {
        // Ignore IndexedDB opt-out mirror failure
      }
    });
  }
}

export function loadDatabaseState(): DatabaseState {
  try {
    const raw = localStorage.getItem(DB_STORAGE_KEY);
    if (raw) {
      return normalizeParsedDatabaseState(JSON.parse(raw));
    }
  } catch {
    // Fallback to clean DB
  }
  return createEmptyDatabaseState();
}

export function saveDatabaseState(state: DatabaseState): StorageWriteResult {
  try {
    localStorage.setItem(DB_STORAGE_KEY, JSON.stringify(state));
    return { ok: true };
  } catch (err) {
    const quotaExceeded = isQuotaExceededError(err);
    return {
      ok: false,
      quotaExceeded,
      error: quotaExceeded
        ? 'Storage quota exceeded. Export a backup or remove large attachments.'
        : 'Failed to save workspace locally.',
    };
  }
}

function writeSyncShadow(key: string, seq: number, payload: unknown): void {
  try {
    const serialized = JSON.stringify({ seq, payload });
    if (serialized.length <= MAX_SYNC_SHADOW_CHARS) {
      localStorage.setItem(key, serialized);
    }
  } catch {
    // Ignore localStorage quota failures cleanly
  }
}

function readSyncShadow<T>(key: string): { seq: number; payload: T } | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { seq?: unknown; payload?: unknown };
    if (
      parsed &&
      typeof parsed === 'object' &&
      typeof parsed.seq === 'number' &&
      Number.isFinite(parsed.seq) &&
      parsed.payload !== undefined
    ) {
      return { seq: parsed.seq, payload: parsed.payload as T };
    }
  } catch {
    // Ignore malformed shadow
  }
  return null;
}

export function flushDatabaseStateSync(state: DatabaseState): boolean {
  const seq = nextPersistSeq();
  if (isIndexedDbAvailable()) {
    writeSyncShadow(PLAIN_DB_SHADOW_KEY, seq, state);
    if (tryIdbSetSync(DB_STORAGE_KEY, state)) {
      return true;
    }
  }
  return saveDatabaseState(state).ok;
}

export async function saveDatabaseStateAsync(
  state: DatabaseState
): Promise<StorageWriteResult> {
  return enqueueStorageWrite(async () => {
    const seq = nextPersistSeq();
    if (isIndexedDbAvailable()) {
      try {
        await idbSetMany([
          [DB_STORAGE_KEY, state],
          [PLAIN_DB_SEQ_KEY, seq],
        ]);
        removeLegacyLocalKeys([DB_STORAGE_KEY, PLAIN_DB_SHADOW_KEY]);
        return { ok: true };
      } catch (err) {
        if (isQuotaExceededError(err)) {
          return {
            ok: false,
            quotaExceeded: true,
            error:
              'Device storage limit reached. Export a backup or remove very large attachments.',
          };
        }
      }
    }
    return saveDatabaseState(state);
  });
}

export async function inspectStorageBootstrap(): Promise<StorageBootstrapResult> {
  const localSettings = loadSettings();
  const localOptOut = isPlainOptOutSet();
  const localMindMapPrefs = loadPlainMindMapPrefs();

  if (isIndexedDbAvailable()) {
    try {
      const [idbVault, idbPlainDb, idbPlainSeq, idbRawSettings, idbOptOut] = await Promise.all([
        idbGet<unknown>(ENCRYPTED_VAULT_KEY),
        idbGet<unknown>(DB_STORAGE_KEY),
        idbGet<number>(PLAIN_DB_SEQ_KEY),
        idbGet<Partial<AppSettings>>(SETTINGS_STORAGE_KEY),
        idbGet<string>(PLAIN_OPT_OUT_KEY),
      ]);
      observePersistSeq(idbPlainSeq);

      let resolvedSettings = localSettings;
      if (idbRawSettings && typeof idbRawSettings === 'object') {
        const { settings, migrated } = normalizeSettingsRecord(idbRawSettings);
        resolvedSettings = settings;
        if (!isEncryptedEnvelope(idbVault)) {
          try {
            localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
          } catch {
            // Ignore localStorage mirror error
          }
          if (migrated) {
            await enqueueStorageWrite(() => idbSet(SETTINGS_STORAGE_KEY, settings)).catch(
              () => undefined
            );
          }
        }
      }

      const plainOptOut = idbOptOut === '1' || localOptOut;
      if (localOptOut && idbOptOut !== '1') {
        await enqueueStorageWrite(() => idbSet(PLAIN_OPT_OUT_KEY, '1')).catch(
          () => undefined
        );
      }

      const vaultShadow = readSyncShadow<unknown>(ENCRYPTED_VAULT_SHADOW_KEY);
      const hasValidVaultShadow = Boolean(
        vaultShadow && isEncryptedEnvelope(vaultShadow.payload)
      );
      if (isEncryptedEnvelope(idbVault) || hasValidVaultShadow) {
        setEncryptedVaultFlag(true);
        removeLegacyLocalKeys([ENCRYPTED_VAULT_KEY]);
        scrubPlaintextStorageSync(resolvedSettings);
        await enqueueStorageWrite(scrubPlaintextIndexedDbKeys);
        return {
          vaultEncrypted: true,
          plainOptOut: false,
          initialDb: createEmptyDatabaseState(),
          settings: {
            ...DEFAULT_SETTINGS,
            themeMode: resolvedSettings.themeMode,
            accentColorHex: resolvedSettings.accentColorHex,
          },
          mindMapPrefs: { ...DEFAULT_MINDMAP_PREFS },
          usingIndexedDb: true,
        };
      }

      // One-time migration: legacy encrypted vault from localStorage -> IndexedDB
      try {
        const legacyVaultRaw = localStorage.getItem(ENCRYPTED_VAULT_KEY);
        if (legacyVaultRaw) {
          const parsedLegacyVault = JSON.parse(legacyVaultRaw) as unknown;
          if (isEncryptedEnvelope(parsedLegacyVault)) {
            setEncryptedVaultFlag(true);
            await enqueueStorageWrite(async () => {
              await idbSet(ENCRYPTED_VAULT_KEY, parsedLegacyVault);
              await scrubPlaintextIndexedDbKeys();
            });
            removeLegacyLocalKeys([ENCRYPTED_VAULT_KEY]);
            scrubPlaintextStorageSync(resolvedSettings);
            return {
              vaultEncrypted: true,
              plainOptOut: false,
              initialDb: createEmptyDatabaseState(),
              settings: {
                ...DEFAULT_SETTINGS,
                themeMode: resolvedSettings.themeMode,
                accentColorHex: resolvedSettings.accentColorHex,
              },
              mindMapPrefs: { ...DEFAULT_MINDMAP_PREFS },
              usingIndexedDb: true,
            };
          }
        }
      } catch {
        // Ignore malformed legacy vault
      }

      setEncryptedVaultFlag(false);

      if (!idbRawSettings) {
        await enqueueStorageWrite(() => idbSet(SETTINGS_STORAGE_KEY, localSettings)).catch(
          () => undefined
        );
      }

      const plainShadow = readSyncShadow<unknown>(PLAIN_DB_SHADOW_KEY);
      const idbSeqNum = typeof idbPlainSeq === 'number' && Number.isFinite(idbPlainSeq) ? idbPlainSeq : 0;
      if (plainShadow && plainShadow.seq > idbSeqNum && typeof plainShadow.payload === 'object' && plainShadow.payload) {
        observePersistSeq(plainShadow.seq);
        const recoveredState = normalizeParsedDatabaseState(plainShadow.payload);
        await enqueueStorageWrite(() =>
          idbSetMany([
            [DB_STORAGE_KEY, recoveredState],
            [PLAIN_DB_SEQ_KEY, plainShadow.seq],
          ])
        ).catch(() => undefined);
        removeLegacyLocalKeys([DB_STORAGE_KEY, PLAIN_DB_SHADOW_KEY]);
        return {
          vaultEncrypted: false,
          plainOptOut,
          initialDb: recoveredState,
          settings: resolvedSettings,
          mindMapPrefs: localMindMapPrefs,
          usingIndexedDb: true,
        };
      }
      removeLegacyLocalKeys([PLAIN_DB_SHADOW_KEY]);

      const plainShadow = readSyncShadow<unknown>(PLAIN_DB_SHADOW_KEY);
      const idbSeqNum = typeof idbPlainSeq === 'number' && Number.isFinite(idbPlainSeq) ? idbPlainSeq : 0;
      if (plainShadow && plainShadow.seq > idbSeqNum && typeof plainShadow.payload === 'object' && plainShadow.payload) {
        observePersistSeq(plainShadow.seq);
        const recoveredState = normalizeParsedDatabaseState(plainShadow.payload);
        await enqueueStorageWrite(() =>
          idbSetMany([
            [DB_STORAGE_KEY, recoveredState],
            [PLAIN_DB_SEQ_KEY, plainShadow.seq],
          ])
        ).catch(() => undefined);
        removeLegacyLocalKeys([DB_STORAGE_KEY, PLAIN_DB_SHADOW_KEY]);
        return {
          vaultEncrypted: false,
          plainOptOut,
          initialDb: recoveredState,
          settings: resolvedSettings,
          mindMapPrefs: localMindMapPrefs,
          usingIndexedDb: true,
        };
      }
      removeLegacyLocalKeys([PLAIN_DB_SHADOW_KEY]);

      if (idbPlainDb && typeof idbPlainDb === 'object') {
        removeLegacyLocalKeys([DB_STORAGE_KEY]);
        return {
          vaultEncrypted: false,
          plainOptOut,
          initialDb: normalizeParsedDatabaseState(idbPlainDb),
          settings: resolvedSettings,
          mindMapPrefs: localMindMapPrefs,
          usingIndexedDb: true,
        };
      }

      // One-time migration: legacy plaintext DB from localStorage -> IndexedDB
      const legacyPlain = loadDatabaseState();
      if (
        legacyPlain.notes.length > 0 ||
        legacyPlain.notebooks.length > 0 ||
        legacyPlain.tags.length > 0 ||
        legacyPlain.history.length > 0
      ) {
        await enqueueStorageWrite(() => idbSet(DB_STORAGE_KEY, legacyPlain));
        removeLegacyLocalKeys([DB_STORAGE_KEY]);
      }

      return {
        vaultEncrypted: false,
        plainOptOut,
        initialDb: legacyPlain,
        settings: resolvedSettings,
        mindMapPrefs: localMindMapPrefs,
        usingIndexedDb: true,
      };
    } catch {
      // Fall back to localStorage below if IndexedDB fails to open
    }
  }

  const encrypted = hasEncryptedVault();
  return {
    vaultEncrypted: encrypted,
    plainOptOut: localOptOut,
    initialDb: encrypted ? createEmptyDatabaseState() : loadDatabaseState(),
    settings: encrypted
      ? {
          ...DEFAULT_SETTINGS,
          themeMode: localSettings.themeMode,
          accentColorHex: localSettings.accentColorHex,
        }
      : localSettings,
    mindMapPrefs: encrypted ? { ...DEFAULT_MINDMAP_PREFS } : localMindMapPrefs,
    usingIndexedDb: false,
  };
}

export interface EncryptedVaultExtras {
  vaultSettings?: AppSettings;
  mindMapPrefs?: MindMapPrefs;
}

function buildEncryptedVaultJson(
  state: DatabaseState,
  extras?: EncryptedVaultExtras
): string {
  const payload: Record<string, unknown> = { ...state };
  if (extras?.vaultSettings) {
    payload.vaultSettings = normalizeSettingsRecord(extras.vaultSettings).settings;
  }
  if (extras?.mindMapPrefs) {
    payload.mindMapPrefs = normalizeMindMapPrefs(extras.mindMapPrefs);
  }
  return JSON.stringify(payload);
}

export async function deriveVaultKeyMaterial(
  passphrase: string
): Promise<{ key: Uint8Array; saltBase64: string }> {
  const saltBytes = randomBytes(16);
  const saltBase64 = bytesToBase64(saltBytes);
  const key = await deriveAesKey(passphrase, saltBytes, VAULT_PBKDF2_ITERATIONS);
  return { key, saltBase64 };
}

export async function createEncryptedVault(
  state: DatabaseState,
  passphrase: string,
  extras?: EncryptedVaultExtras
): Promise<{ key: Uint8Array; saltBase64: string }> {
  const { envelope, key, saltBase64 } = await encryptWithPassphrase(
    buildEncryptedVaultJson(state, extras),
    passphrase
  );

  await enqueueStorageWrite(async () => {
    const seq = nextPersistSeq();
    if (isIndexedDbAvailable()) {
      try {
        await idbSetMany([
          [ENCRYPTED_VAULT_KEY, envelope],
          [VAULT_SEQ_KEY, seq],
        ]);
        setEncryptedVaultFlag(true);
        await scrubPlaintextIndexedDbKeys();
        removeLegacyLocalKeys([ENCRYPTED_VAULT_KEY, ENCRYPTED_VAULT_SHADOW_KEY]);
        scrubPlaintextStorageSync(extras?.vaultSettings);
        return;
      } catch (err) {
        if (isQuotaExceededError(err)) {
          throw new Error(
            'Device storage quota exceeded. Export a backup and remove large attachments before enabling encryption.'
          );
        }
      }
    }

    try {
      localStorage.setItem(ENCRYPTED_VAULT_KEY, JSON.stringify(envelope));
      setEncryptedVaultFlag(true);
      scrubPlaintextStorageSync(extras?.vaultSettings);
    } catch (err) {
      if (isQuotaExceededError(err)) {
        throw new Error(
          'Browser storage quota exceeded. Export a backup and remove large attachments before enabling encryption.'
        );
      }
      throw new Error('Failed to store encrypted vault locally.');
    }
  });

  return { key, saltBase64 };
}

export async function loadEncryptedVault(
  passphrase: string
): Promise<{
  state: DatabaseState;
  vaultSettings: AppSettings;
  mindMapPrefs: MindMapPrefs;
  key: Uint8Array;
  saltBase64: string;
  needsMigrationReseal: boolean;
}> {
  let parsedEnvelope: unknown = null;
  let idbEnvelope: unknown = null;
  let idbSeq = 0;

  if (isIndexedDbAvailable()) {
    try {
      const [vaultVal, seqVal] = await Promise.all([
        idbGet<EncryptedEnvelope>(ENCRYPTED_VAULT_KEY),
        idbGet<number>(VAULT_SEQ_KEY),
      ]);
      idbEnvelope = vaultVal;
      if (typeof seqVal === 'number' && Number.isFinite(seqVal)) {
        idbSeq = seqVal;
        observePersistSeq(seqVal);
      }
    } catch {
      idbEnvelope = null;
    }
  }

  const vaultShadow = readSyncShadow<unknown>(ENCRYPTED_VAULT_SHADOW_KEY);
  let recoveredFromShadow = false;
  if (vaultShadow && vaultShadow.seq > idbSeq && isEncryptedEnvelope(vaultShadow.payload)) {
    observePersistSeq(vaultShadow.seq);
    parsedEnvelope = vaultShadow.payload;
    recoveredFromShadow = true;
  } else {
    parsedEnvelope = idbEnvelope;
  }

  if (!parsedEnvelope) {
    const raw = localStorage.getItem(ENCRYPTED_VAULT_KEY);
    if (!raw) {
      throw new Error('Encrypted vault not found.');
    }
    try {
      parsedEnvelope = JSON.parse(raw);
    } catch {
      throw new Error('Encrypted vault data is corrupted.');
    }
  }

  if (!isEncryptedEnvelope(parsedEnvelope)) {
    throw new Error('Encrypted vault format is invalid.');
  }

  let plaintext: string;
  let key: Uint8Array;
  let saltBase64: string;
  try {
    const decrypted = await decryptWithPassphrase(parsedEnvelope, passphrase);
    plaintext = decrypted.plaintext;
    key = decrypted.key;
    saltBase64 = decrypted.saltBase64;
  } catch {
    if (recoveredFromShadow && isEncryptedEnvelope(idbEnvelope)) {
      try {
        const fallbackDecrypted = await decryptWithPassphrase(idbEnvelope, passphrase);
        plaintext = fallbackDecrypted.plaintext;
        key = fallbackDecrypted.key;
        saltBase64 = fallbackDecrypted.saltBase64;
        recoveredFromShadow = false;
      } catch {
        throw new Error('Incorrect master password.');
      }
    } else {
      throw new Error('Incorrect master password.');
    }
  }

  let needsMigrationReseal = recoveredFromShadow;
  try {
    const parsedObj = JSON.parse(plaintext) as Record<string, unknown>;
    const state = normalizeParsedDatabaseState(parsedObj);

    let vaultSettings: AppSettings;
    if (parsedObj.vaultSettings && typeof parsedObj.vaultSettings === 'object') {
      vaultSettings = normalizeSettingsRecord(
        parsedObj.vaultSettings as Partial<AppSettings>
      ).settings;
    } else {
      let legacyIdbSettings: Partial<AppSettings> | undefined;
      if (isIndexedDbAvailable()) {
        legacyIdbSettings = await idbGet<Partial<AppSettings>>(SETTINGS_STORAGE_KEY).catch(
          () => undefined
        );
      }
      vaultSettings =
        legacyIdbSettings && typeof legacyIdbSettings === 'object'
          ? normalizeSettingsRecord(legacyIdbSettings).settings
          : loadSettings();
      needsMigrationReseal = true;
    }

    if (!vaultSettings.privateSafePasscode && state.privateSafePasscode) {
      vaultSettings = { ...vaultSettings, privateSafePasscode: state.privateSafePasscode };
    } else if (vaultSettings.privateSafePasscode && !state.privateSafePasscode) {
      state.privateSafePasscode = vaultSettings.privateSafePasscode;
    }

    let mindMapPrefs: MindMapPrefs;
    if (parsedObj.mindMapPrefs && typeof parsedObj.mindMapPrefs === 'object') {
      mindMapPrefs = normalizeMindMapPrefs(parsedObj.mindMapPrefs);
    } else {
      mindMapPrefs = loadPlainMindMapPrefs();
      needsMigrationReseal = true;
    }

    let hasPlainResidual = false;
    try {
      hasPlainResidual = Boolean(
        localStorage.getItem(SETTINGS_STORAGE_KEY) ||
          localStorage.getItem(MINDMAP_OFFSETS_STORAGE_KEY) ||
          localStorage.getItem(MINDMAP_HIDDEN_FOLDERS_STORAGE_KEY) ||
          localStorage.getItem(MINDMAP_NAV_MODE_STORAGE_KEY)
      );
    } catch {
      hasPlainResidual = false;
    }
    if (needsMigrationReseal || hasPlainResidual) {
      scrubPlaintextSecretsForEncryptedVault(vaultSettings);
    }

    return {
      state,
      vaultSettings,
      mindMapPrefs,
      key,
      saltBase64,
      needsMigrationReseal,
    };
  } catch {
    throw new Error('Decrypted vault payload is invalid.');
  }
}

export function saveEncryptedVaultWithKey(
  state: DatabaseState,
  key: Uint8Array,
  saltBase64: string,
  extras?: EncryptedVaultExtras
): StorageWriteResult {
  try {
    const envelope = encryptTextWithKey(
      buildEncryptedVaultJson(state, extras),
      key,
      saltBase64,
      VAULT_PBKDF2_ITERATIONS
    );
    localStorage.setItem(ENCRYPTED_VAULT_KEY, JSON.stringify(envelope));
    scrubPlaintextSecretsForEncryptedVault(extras?.vaultSettings);
    return { ok: true };
  } catch (err) {
    const quotaExceeded = isQuotaExceededError(err);
    return {
      ok: false,
      quotaExceeded,
      error: quotaExceeded
        ? 'Encrypted vault exceeded browser storage quota. Export a backup or remove large attachments.'
        : 'Failed to save encrypted vault locally.',
    };
  }
}

export function flushEncryptedVaultWithKeySync(
  state: DatabaseState,
  key: Uint8Array,
  saltBase64: string,
  extras?: EncryptedVaultExtras
): boolean {
  try {
    const envelope = encryptTextWithKey(
      buildEncryptedVaultJson(state, extras),
      key,
      saltBase64,
      VAULT_PBKDF2_ITERATIONS
    );
    const seq = nextPersistSeq();
    if (isIndexedDbAvailable()) {
      writeSyncShadow(ENCRYPTED_VAULT_SHADOW_KEY, seq, envelope);
      if (tryIdbSetSync(ENCRYPTED_VAULT_KEY, envelope)) {
        setEncryptedVaultFlag(true);
        scrubPlaintextStorageSync(extras?.vaultSettings);
        return true;
      }
    }
    localStorage.setItem(ENCRYPTED_VAULT_KEY, JSON.stringify(envelope));
    setEncryptedVaultFlag(true);
    scrubPlaintextStorageSync(extras?.vaultSettings);
    return true;
  } catch {
    return false;
  }
}

export async function saveEncryptedVaultWithKeyAsync(
  state: DatabaseState,
  key: Uint8Array,
  saltBase64: string,
  extras?: EncryptedVaultExtras
): Promise<StorageWriteResult> {
  return enqueueStorageWrite(async () => {
    let envelope: EncryptedEnvelope;
    try {
      envelope = encryptTextWithKey(
        buildEncryptedVaultJson(state, extras),
        key,
        saltBase64,
        VAULT_PBKDF2_ITERATIONS
      );
    } catch {
      return {
        ok: false,
        error: 'Failed to encrypt vault locally.',
      };
    }

    const seq = nextPersistSeq();
    if (isIndexedDbAvailable()) {
      try {
        await idbSetMany([
          [ENCRYPTED_VAULT_KEY, envelope],
          [VAULT_SEQ_KEY, seq],
        ]);
        setEncryptedVaultFlag(true);
        await scrubPlaintextIndexedDbKeys();
        removeLegacyLocalKeys([ENCRYPTED_VAULT_KEY, ENCRYPTED_VAULT_SHADOW_KEY]);
        scrubPlaintextStorageSync(extras?.vaultSettings);
        return { ok: true };
      } catch (err) {
        if (isQuotaExceededError(err)) {
          return {
            ok: false,
            quotaExceeded: true,
            error:
              'Encrypted vault exceeded device storage limit. Export a backup or remove large attachments.',
          };
        }
      }
    }

    try {
      localStorage.setItem(ENCRYPTED_VAULT_KEY, JSON.stringify(envelope));
      setEncryptedVaultFlag(true);
      scrubPlaintextStorageSync(extras?.vaultSettings);
      return { ok: true };
    } catch (err) {
      const quotaExceeded = isQuotaExceededError(err);
      return {
        ok: false,
        quotaExceeded,
        error: quotaExceeded
          ? 'Encrypted vault exceeded browser storage quota. Export a backup or remove large attachments.'
          : 'Failed to save encrypted vault locally.',
      };
    }
  });
}

export function loadSettings(): AppSettings {
  if (hasEncryptedVault()) {
    return loadDisplayThemeFallback();
  }
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) {
      const { settings, migrated } = normalizeSettingsRecord(
        JSON.parse(raw) as Partial<AppSettings>
      );
      if (migrated) {
        saveSettings(settings);
      }
      return settings;
    }
  } catch {
    // Fallback
  }
  return loadDisplayThemeFallback();
}

export function saveSettings(settings: AppSettings): StorageWriteResult {
  if (hasEncryptedVault()) {
    saveDisplayThemePref(settings);
    return { ok: true };
  }
  const { settings: normalized } = normalizeSettingsRecord(settings);
  if (isIndexedDbAvailable()) {
    void enqueueStorageWrite(async () => {
      try {
        await idbSet(SETTINGS_STORAGE_KEY, normalized);
      } catch {
        // Ignore IndexedDB settings mirror error
      }
    });
  }
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
    return { ok: true };
  } catch (err) {
    const quotaExceeded = isQuotaExceededError(err);
    return {
      ok: false,
      quotaExceeded,
      error: quotaExceeded
        ? 'Storage quota exceeded while saving settings.'
        : 'Failed to save settings.',
    };
  }
}

export function sortNotesList(notes: Note[], sortOrder: NoteSortOrder): Note[] {
  return [...notes].sort((a, b) => {
    if (a.isPinned !== b.isPinned) {
      return a.isPinned ? -1 : 1;
    }
    const dir = sortOrder.direction === 'ASCENDING' ? 1 : -1;
    if (sortOrder.criteria === 'TITLE') {
      return a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) * dir;
    }
    if (sortOrder.criteria === 'DATE_CREATED') {
      return (a.createdTimestamp - b.createdTimestamp) * dir;
    }
    return (a.updatedTimestamp - b.updatedTimestamp) * dir;
  });
}

export function purgeOldTrashFromState(state: DatabaseState, daysOld = 30): DatabaseState {
  const cutoff = Date.now() - daysOld * 24 * 60 * 60 * 1000;
  const purgedIds: number[] = [];
  const keptNotes = state.notes.filter((n) => {
    const expired = n.isInTrash && n.trashedTimestamp > 0 && n.trashedTimestamp < cutoff;
    if (expired) purgedIds.push(n.id);
    return !expired;
  });
  if (purgedIds.length === 0) return state;
  const keptIds = new Set(keptNotes.map((n) => n.id));
  const tombstones = withRecordedTombstones(state.tombstones, { noteIds: purgedIds });
  return {
    ...state,
    notes: keptNotes,
    history: state.history.filter((h) => keptIds.has(h.noteId)),
    ...(tombstones ? { tombstones } : {}),
  };
}

export function compactAttachmentsForHistory(attachmentsJson?: string | null): string {
  if (!attachmentsJson || !attachmentsJson.trim()) return '[]';
  try {
    const parsed = JSON.parse(attachmentsJson);
    if (!Array.isArray(parsed)) return '[]';
    const compacted = parsed.map((item) => {
      if (!item || typeof item !== 'object') return item;
      const att = item as NoteAttachment;
      if (
        typeof att.uriOrPath === 'string' &&
        att.uriOrPath.startsWith('data:') &&
        att.uriOrPath.length > MAX_HISTORY_DATA_URI_LENGTH
      ) {
        return { ...att, uriOrPath: '' };
      }
      return att;
    });
    return JSON.stringify(compacted);
  } catch {
    return attachmentsJson;
  }
}

export function rehydrateHistoryAttachments(
  historyAttachmentsJson?: string | null,
  currentAttachmentsJson?: string | null
): string {
  if (!historyAttachmentsJson || !historyAttachmentsJson.trim()) return '[]';
  try {
    const histParsed = JSON.parse(historyAttachmentsJson);
    if (!Array.isArray(histParsed)) return '[]';
    const uriById = new Map<string, string>();
    try {
      const curParsed = JSON.parse(currentAttachmentsJson || '[]');
      if (Array.isArray(curParsed)) {
        curParsed.forEach((item) => {
          if (item && typeof item === 'object') {
            const att = item as Partial<NoteAttachment>;
            if (typeof att.id === 'string' && typeof att.uriOrPath === 'string' && att.uriOrPath) {
              uriById.set(att.id, att.uriOrPath);
            }
          }
        });
      }
    } catch {
      // Ignore current attachment parse errors
    }

    const hydrated = histParsed.map((item) => {
      if (!item || typeof item !== 'object') return item;
      const att = item as NoteAttachment;
      if (!att.uriOrPath && typeof att.id === 'string' && uriById.has(att.id)) {
        return { ...att, uriOrPath: uriById.get(att.id)! };
      }
      return att;
    });
    return JSON.stringify(hydrated);
  } catch {
    return historyAttachmentsJson;
  }
}

export function compactBlocksForHistory(blocksJson?: string | null): string | null {
  if (!blocksJson || !blocksJson.trim()) return null;
  try {
    const parsed = JSON.parse(blocksJson);
    if (!Array.isArray(parsed)) return null;
    const compacted = parsed.map((blk) => {
      if (!blk || typeof blk !== 'object') return blk;
      const block = blk as NoteBlock;
      if (
        block.kind === 'ATTACHMENT' &&
        block.attachment &&
        typeof block.attachment.uriOrPath === 'string' &&
        block.attachment.uriOrPath.startsWith('data:') &&
        block.attachment.uriOrPath.length > MAX_HISTORY_DATA_URI_LENGTH
      ) {
        return {
          ...block,
          attachment: { ...block.attachment, uriOrPath: '' },
        };
      }
      return block;
    });
    return JSON.stringify(compacted);
  } catch {
    return blocksJson;
  }
}

export function rehydrateHistoryBlocks(
  historyBlocksJson?: string | null,
  currentBlocksJson?: string | null,
  currentAttachmentsJson?: string | null
): string | null {
  if (!historyBlocksJson || !historyBlocksJson.trim()) return null;
  try {
    const histParsed = JSON.parse(historyBlocksJson);
    if (!Array.isArray(histParsed)) return null;
    const uriById = new Map<string, string>();
    try {
      const curAtts = JSON.parse(currentAttachmentsJson || '[]');
      if (Array.isArray(curAtts)) {
        curAtts.forEach((item) => {
          if (item && typeof item === 'object') {
            const att = item as Partial<NoteAttachment>;
            if (typeof att.id === 'string' && typeof att.uriOrPath === 'string' && att.uriOrPath) {
              uriById.set(att.id, att.uriOrPath);
            }
          }
        });
      }
      const curBlocks = JSON.parse(currentBlocksJson || '[]');
      if (Array.isArray(curBlocks)) {
        curBlocks.forEach((blk) => {
          if (blk && typeof blk === 'object' && (blk as NoteBlock).kind === 'ATTACHMENT') {
            const att = (blk as Extract<NoteBlock, { kind: 'ATTACHMENT' }>).attachment;
            if (att && typeof att.id === 'string' && typeof att.uriOrPath === 'string' && att.uriOrPath) {
              uriById.set(att.id, att.uriOrPath);
            }
          }
        });
      }
    } catch {
      // Ignore current block parse errors
    }

    const hydrated = histParsed.map((blk) => {
      if (!blk || typeof blk !== 'object') return blk;
      const block = blk as NoteBlock;
      if (
        block.kind === 'ATTACHMENT' &&
        block.attachment &&
        !block.attachment.uriOrPath &&
        typeof block.attachment.id === 'string' &&
        uriById.has(block.attachment.id)
      ) {
        return {
          ...block,
          attachment: {
            ...block.attachment,
            uriOrPath: uriById.get(block.attachment.id)!,
          },
        };
      }
      return block;
    });
    return JSON.stringify(hydrated);
  } catch {
    return historyBlocksJson;
  }
}

export function appendHistorySnapshot(
  state: DatabaseState,
  note: Note,
  summary = 'Version snapshot'
): DatabaseState {
  if (!note.id) return state;
  const compactedAttachments = compactAttachmentsForHistory(note.attachmentsJson);
  const compactedBlocks = compactBlocksForHistory(note.blocksJson);
  const nextSketch = note.sketchPath ?? null;
  const nextSmartCard = note.smartCardMetaJson ?? null;
  const nextTableData = note.tableDataJson ?? null;
  const nextCodeBlocks = note.codeBlocksJson ?? null;

  const existing = state.history
    .filter((h) => h.noteId === note.id)
    .sort((a, b) => b.timestamp - a.timestamp);
  const latest = existing[0];
  if (
    latest &&
    latest.title === note.title &&
    latest.content === note.content &&
    latest.checklistJson === note.checklistJson &&
    latest.tagsCsv === note.tagsCsv &&
    latest.attachmentsJson === compactedAttachments &&
    (latest.sketchPath ?? null) === nextSketch &&
    (latest.smartCardMetaJson ?? null) === nextSmartCard &&
    (latest.tableDataJson ?? null) === nextTableData &&
    (latest.codeBlocksJson ?? null) === nextCodeBlocks &&
    (latest.blocksJson ?? null) === compactedBlocks
  ) {
    return state;
  }

  const snapshotId = state.nextId;
  const snapshot: NoteHistory = {
    id: snapshotId,
    noteId: note.id,
    timestamp: Date.now(),
    title: note.title,
    content: note.content,
    checklistJson: note.checklistJson,
    attachmentsJson: compactedAttachments,
    sketchPath: nextSketch,
    smartCardMetaJson: nextSmartCard,
    tableDataJson: nextTableData,
    codeBlocksJson: nextCodeBlocks,
    blocksJson: compactedBlocks,
    tagsCsv: note.tagsCsv,
    colorHex: note.colorHex,
    fontName: note.fontName,
    fontSizeSp: note.fontSizeSp,
    changeSummary: summary,
  };

  let nextHistory = [snapshot, ...state.history];
  const noteHistories = nextHistory
    .filter((h) => h.noteId === note.id)
    .sort((a, b) => b.timestamp - a.timestamp);
  if (noteHistories.length > MAX_HISTORY_PER_NOTE) {
    const dropIds = new Set(
      noteHistories.slice(MAX_HISTORY_PER_NOTE).map((h) => h.id)
    );
    nextHistory = nextHistory.filter((h) => !dropIds.has(h.id));
  }

  return {
    ...state,
    history: nextHistory,
    nextId: snapshotId + 1,
  };
}

export function deleteNotebooksBatchWithActionInState(
  state: DatabaseState,
  notebookIds: number[],
  action: DeleteNotebookAction,
  targetNotebookId: number | null = null,
  targetNotebookName = 'Uncategorized'
): DatabaseState {
  const deleteSet = new Set(notebookIds);
  if (deleteSet.size === 0) return state;

  const safeTargetId =
    action === 'MOVE_TO_OTHER_NOTEBOOK' &&
    targetNotebookId !== null &&
    !deleteSet.has(targetNotebookId)
      ? targetNotebookId
      : null;
  const targetNotebook =
    safeTargetId !== null
      ? state.notebooks.find((nb) => nb.id === safeTargetId)
      : undefined;
  const safeTargetName = targetNotebook
    ? targetNotebook.name
    : safeTargetId !== null
    ? targetNotebookName
    : 'Uncategorized';
  const now = Date.now();

  const updatedNotes = state.notes.map((note) => {
    if (note.notebookId === null || !deleteSet.has(note.notebookId)) return note;
    if (action === 'MOVE_TO_OTHER_NOTEBOOK' && safeTargetId !== null) {
      return {
        ...note,
        notebookId: safeTargetId,
        notebookName: safeTargetName,
        colorHex: targetNotebook ? targetNotebook.colorHex : note.colorHex,
      };
    }
    if (action === 'MOVE_TO_TRASH') {
      return { ...note, isInTrash: true, isPinned: false, trashedTimestamp: now };
    }
    return {
      ...note,
      notebookId: null,
      notebookName: 'Uncategorized',
      colorHex: '#FFFFFF',
    };
  });

  const hasSealedNotes = state.notes.some(isNoteAlreadySealed);
  const nextPendingOps: PendingNotebookOp[] = state.pendingNotebookOps
    ? [...state.pendingNotebookOps]
    : [];
  if (hasSealedNotes) {
    for (const nbId of deleteSet) {
      nextPendingOps.push({
        notebookId: nbId,
        action,
        targetNotebookId: action === 'MOVE_TO_OTHER_NOTEBOOK' ? safeTargetId : null,
        targetNotebookName: safeTargetName,
        ...(targetNotebook ? { targetColorHex: targetNotebook.colorHex } : {}),
        timestamp: now,
      });
    }
  }

  const tombstones = withRecordedTombstones(
    state.tombstones,
    { notebookIds: Array.from(deleteSet) },
    now
  );

  return {
    ...state,
    notes: updatedNotes,
    notebooks: state.notebooks.filter((nb) => !deleteSet.has(nb.id)),
    pendingNotebookOps: nextPendingOps.length > 0 ? nextPendingOps : undefined,
    ...(tombstones ? { tombstones } : {}),
  };
}

export function deleteNotebookWithActionInState(
  state: DatabaseState,
  notebookId: number,
  action: DeleteNotebookAction,
  targetNotebookId: number | null = null,
  targetNotebookName = 'Uncategorized'
): DatabaseState {
  return deleteNotebooksBatchWithActionInState(
    state,
    [notebookId],
    action,
    targetNotebookId,
    targetNotebookName
  );
}

interface SealedPrivateSecretBody {
  title: string;
  content: string;
  notebookId: number | null;
  notebookName: string;
  colorHex: string;
  tagsCsv: string;
  checklistJson: string;
  attachmentsJson: string;
  sketchPath: string | null;
  smartCardMetaJson: string | null;
  tableDataJson: string | null;
  codeBlocksJson: string | null;
  blocksJson: string | null;
  linkedNoteIds: number[];
  sealedHistory: NoteHistory[];
}

export function isNoteAlreadySealed(note: Note): boolean {
  return Boolean(
    note.isPrivate &&
      note.sealedPayload &&
      isEncryptedEnvelope(note.sealedPayload) &&
      !note.title &&
      !note.content &&
      note.checklistJson === '[]' &&
      note.attachmentsJson === '[]' &&
      !note.sketchPath &&
      !note.blocksJson
  );
}

export async function derivePrivateSealKey(
  pin: string
): Promise<{ key: Uint8Array; saltBase64: string; iterations: number } | null> {
  const cleanPin = (pin || '').trim();
  if (!cleanPin) return null;
  const saltBytes = randomBytes(16);
  const saltBase64 = bytesToBase64(saltBytes);
  const key = await deriveAesKey(cleanPin, saltBytes, PIN_PBKDF2_ITERATIONS);
  return { key, saltBase64, iterations: PIN_PBKDF2_ITERATIONS };
}

export function sealPrivateNotesInStateWithKey(
  state: DatabaseState,
  key: Uint8Array,
  saltBase64: string,
  iterations = PIN_PBKDF2_ITERATIONS
): DatabaseState {
  const needsSealing = state.notes.some((n) => n.isPrivate && !isNoteAlreadySealed(n));
  const privateIds = new Set(state.notes.filter((n) => n.isPrivate).map((n) => n.id));
  const hasExposedHistory = state.history.some((h) => privateIds.has(h.noteId));
  if (!needsSealing && !hasExposedHistory) {
    return state;
  }

  const historyByNote = new Map<number, NoteHistory[]>();
  const remainingHistory: NoteHistory[] = [];
  for (const h of state.history) {
    if (privateIds.has(h.noteId)) {
      const list = historyByNote.get(h.noteId) || [];
      list.push(h);
      historyByNote.set(h.noteId, list);
    } else {
      remainingHistory.push(h);
    }
  }

  const sealedNotes = state.notes.map((note) => {
    if (!note.isPrivate) return note;
    if (isNoteAlreadySealed(note)) {
      return note;
    }
    const noteHistories = historyByNote.get(note.id) || [];
    const sealedBlobIds = Array.from(collectReferencedBlobIds([note], noteHistories));
    const secretBody: SealedPrivateSecretBody = {
      title: note.title || '',
      content: note.content || '',
      notebookId: note.notebookId ?? null,
      notebookName: note.notebookName || 'Uncategorized',
      colorHex: note.colorHex || '#FFFFFF',
      tagsCsv: note.tagsCsv || '',
      checklistJson: note.checklistJson || '[]',
      attachmentsJson: note.attachmentsJson || '[]',
      sketchPath: note.sketchPath ?? null,
      smartCardMetaJson: note.smartCardMetaJson ?? null,
      tableDataJson: note.tableDataJson ?? null,
      codeBlocksJson: note.codeBlocksJson ?? null,
      blocksJson: note.blocksJson ?? null,
      linkedNoteIds: Array.isArray(note.linkedNoteIds) ? note.linkedNoteIds : [],
      sealedHistory: noteHistories,
    };
    const envelope = encryptTextWithKey(
      JSON.stringify(secretBody),
      key,
      saltBase64,
      iterations
    );
    return {
      ...note,
      title: '',
      content: '',
      notebookId: null,
      notebookName: 'PrivateSafe',
      colorHex: '#FFFFFF',
      tagsCsv: '',
      checklistJson: '[]',
      attachmentsJson: '[]',
      sketchPath: null,
      smartCardMetaJson: null,
      tableDataJson: null,
      codeBlocksJson: null,
      blocksJson: null,
      linkedNoteIds: [],
      sealedBlobIds,
      sealedPayload: envelope,
    };
  });

  return {
    ...state,
    notes: sealedNotes,
    history: remainingHistory,
  };
}

export function sealPrivateNotesInStateSync(
  state: DatabaseState,
  pin: string
): DatabaseState {
  const cleanPin = (pin || '').trim();
  if (!cleanPin) return state;
  const needsSealing = state.notes.some((n) => n.isPrivate && !isNoteAlreadySealed(n));
  const privateIds = new Set(state.notes.filter((n) => n.isPrivate).map((n) => n.id));
  const hasExposedHistory = state.history.some((h) => privateIds.has(h.noteId));
  if (!needsSealing && !hasExposedHistory) {
    return state;
  }

  const saltBytes = randomBytes(16);
  const saltBase64 = bytesToBase64(saltBytes);
  const key = deriveAesKeySync(cleanPin, saltBytes, PIN_PBKDF2_ITERATIONS);
  try {
    return sealPrivateNotesInStateWithKey(
      state,
      key,
      saltBase64,
      PIN_PBKDF2_ITERATIONS
    );
  } finally {
    key.fill(0);
  }
}

export function sealPrivateNotesInStateSync(
  state: DatabaseState,
  pin: string
): DatabaseState {
  const cleanPin = (pin || '').trim();
  if (!cleanPin) return state;
  const needsSealing = state.notes.some((n) => n.isPrivate && !isNoteAlreadySealed(n));
  const privateIds = new Set(state.notes.filter((n) => n.isPrivate).map((n) => n.id));
  const hasExposedHistory = state.history.some((h) => privateIds.has(h.noteId));
  if (!needsSealing && !hasExposedHistory) {
    return state;
  }

  const saltBytes = randomBytes(16);
  const saltBase64 = bytesToBase64(saltBytes);
  const key = deriveAesKeySync(cleanPin, saltBytes, PIN_PBKDF2_ITERATIONS);
  try {
    return sealPrivateNotesInStateWithKey(
      state,
      key,
      saltBase64,
      PIN_PBKDF2_ITERATIONS
    );
  } finally {
    key.fill(0);
  }
}

export async function sealPrivateNotesInState(
  state: DatabaseState,
  pin: string
): Promise<DatabaseState> {
  const needsSealing = state.notes.some((n) => n.isPrivate && !isNoteAlreadySealed(n));
  const privateIds = new Set(state.notes.filter((n) => n.isPrivate).map((n) => n.id));
  const hasExposedHistory = state.history.some((h) => privateIds.has(h.noteId));
  if (!needsSealing && !hasExposedHistory) {
    return state;
  }

  const derived = await derivePrivateSealKey(pin);
  if (!derived) return state;

  try {
    return sealPrivateNotesInStateWithKey(
      state,
      derived.key,
      derived.saltBase64,
      derived.iterations
    );
  } finally {
    derived.key.fill(0);
  }
}

export async function unsealPrivateNotesInState(
  state: DatabaseState,
  pin: string
): Promise<DatabaseState> {
  const cleanPin = (pin || '').trim();
  if (!cleanPin) return state;

  const sealedNotes = state.notes.filter(
    (n) => n.isPrivate && n.sealedPayload && isEncryptedEnvelope(n.sealedPayload)
  );
  if (sealedNotes.length === 0) return state;

  const sortedPendingOps = Array.isArray(state.pendingNotebookOps)
    ? [...state.pendingNotebookOps].sort((a, b) => a.timestamp - b.timestamp)
    : [];
  const notebookById = new Map(state.notebooks.map((nb) => [nb.id, nb]));

  const derivedKeys = new Map<string, Uint8Array>();
  try {
    const restoredHistories: NoteHistory[] = [];
    const existingHistoryIds = new Set(state.history.map((h) => h.id));
    let anyChanged = false;

    const nextNotes = await Promise.all(
      state.notes.map(async (note) => {
        if (!note.isPrivate || !note.sealedPayload || !isEncryptedEnvelope(note.sealedPayload)) {
          return note;
        }
        const env = note.sealedPayload;
        const cacheId = `${env.iterations}:${env.salt}`;
        let key = derivedKeys.get(cacheId);
        if (!key) {
          key = await deriveAesKey(cleanPin, base64ToBytes(env.salt), env.iterations);
          derivedKeys.set(cacheId, key);
        }
        try {
          const plaintext = decryptTextWithKey(env, key);
          const body = JSON.parse(plaintext) as Partial<SealedPrivateSecretBody>;
          if (Array.isArray(body.sealedHistory)) {
            for (const h of body.sealedHistory) {
              if (h && typeof h.id === 'number' && !existingHistoryIds.has(h.id)) {
                existingHistoryIds.add(h.id);
                restoredHistories.push(h);
              }
            }
          }

          let curNotebookId: number | null =
            typeof body.notebookId === 'number' ? body.notebookId : null;
          let curNotebookName =
            typeof body.notebookName === 'string' ? body.notebookName : 'Uncategorized';
          let curColorHex = typeof body.colorHex === 'string' ? body.colorHex : '#FFFFFF';
          let curIsInTrash = note.isInTrash;
          let curIsPinned = note.isPinned;
          let curTrashedTimestamp = note.trashedTimestamp;

          for (const op of sortedPendingOps) {
            if (curNotebookId !== op.notebookId) continue;
            if (op.action === 'RENAME') {
              if (op.targetNotebookName) curNotebookName = op.targetNotebookName;
              if (op.targetColorHex) curColorHex = op.targetColorHex;
            } else if (
              op.action === 'MOVE_TO_OTHER_NOTEBOOK' &&
              op.targetNotebookId !== null &&
              op.targetNotebookId !== undefined
            ) {
              curNotebookId = op.targetNotebookId;
              curNotebookName = op.targetNotebookName || curNotebookName;
              if (op.targetColorHex) curColorHex = op.targetColorHex;
            } else if (op.action === 'MOVE_TO_UNCATEGORIZED') {
              curNotebookId = null;
              curNotebookName = 'Uncategorized';
              curColorHex = '#FFFFFF';
            } else if (op.action === 'MOVE_TO_TRASH') {
              curIsInTrash = true;
              curIsPinned = false;
              if (!curTrashedTimestamp) {
                curTrashedTimestamp = op.timestamp;
              }
            }
          }

          if (curNotebookId !== null) {
            const currentNb = notebookById.get(curNotebookId);
            if (currentNb) {
              curNotebookName = currentNb.name;
            } else {
              curNotebookId = null;
              curNotebookName = 'Uncategorized';
            }
          }

          anyChanged = true;
          const { sealedBlobIds: _ignoredBlobIds, ...noteRest } = note;
          void _ignoredBlobIds;
          return {
            ...noteRest,
            title: typeof body.title === 'string' ? body.title : '',
            content: typeof body.content === 'string' ? body.content : '',
            notebookId: curNotebookId,
            notebookName: curNotebookName,
            colorHex: curColorHex,
            isInTrash: curIsInTrash,
            isPinned: curIsPinned,
            trashedTimestamp: curTrashedTimestamp,
            tagsCsv: typeof body.tagsCsv === 'string' ? body.tagsCsv : '',
            checklistJson:
              typeof body.checklistJson === 'string' ? body.checklistJson : '[]',
            attachmentsJson:
              typeof body.attachmentsJson === 'string' ? body.attachmentsJson : '[]',
            sketchPath: typeof body.sketchPath === 'string' ? body.sketchPath : null,
            smartCardMetaJson:
              typeof body.smartCardMetaJson === 'string' ? body.smartCardMetaJson : null,
            tableDataJson:
              typeof body.tableDataJson === 'string' ? body.tableDataJson : null,
            codeBlocksJson:
              typeof body.codeBlocksJson === 'string' ? body.codeBlocksJson : null,
            blocksJson: typeof body.blocksJson === 'string' ? body.blocksJson : null,
            linkedNoteIds: Array.isArray(body.linkedNoteIds) ? body.linkedNoteIds : [],
            sealedPayload: null,
          };
        } catch {
          return note;
        }
      })
    );

    if (!anyChanged && restoredHistories.length === 0) {
      return state;
    }

    const mergedHistory = [...restoredHistories, ...state.history].sort(
      (a, b) => b.timestamp - a.timestamp
    );
    const stillHasSealed = nextNotes.some(isNoteAlreadySealed);

    return {
      ...state,
      notes: nextNotes,
      history: mergedHistory,
      pendingNotebookOps: stillHasSealed ? state.pendingNotebookOps : undefined,
    };
  } finally {
    for (const k of derivedKeys.values()) {
      k.fill(0);
    }
    derivedKeys.clear();
  }
}
