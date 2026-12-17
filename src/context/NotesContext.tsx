import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AppSettings,
  ChecklistItem,
  DeleteNotebookAction,
  DeletionTombstones,
  FilterState,
  NavSection,
  Note,
  NoteBlock,
  Notebook,
  NoteHistory,
  NoteSortOrder,
  NoteType,
  PendingNotebookOp,
  Tag,
} from '../types/models';
import {
  appendHistorySnapshot,
  clearPlaintextStorageOnLockAsync,
  compactAttachmentsForHistory,
  compactBlocksForHistory,
  createEmptyDatabaseState,
  DatabaseState,
  DEFAULT_MINDMAP_PREFS,
  DEFAULT_SETTINGS,
  deleteNotebooksBatchWithActionInState,
  deleteNotebookWithActionInState,
  derivePrivateSealKey,
  deriveVaultKeyMaterial,
  flushDatabaseStateSync,
  flushEncryptedVaultWithKeySync,
  hasEncryptedVault,
  inspectStorageBootstrap,
  isNoteAlreadySealed,
  isPlainOptOutSet,
  loadEncryptedVault,
  loadPlainMindMapPrefs,
  loadSettings,
  MindMapPrefs,
  normalizeTombstones,
  purgeOldTrashFromState,
  rehydrateHistoryAttachments,
  rehydrateHistoryBlocks,
  saveDatabaseStateAsync,
  saveDisplayThemePref,
  saveEncryptedVaultWithKeyAsync,
  savePlainMindMapPrefs,
  saveSettings,
  sealPrivateNotesInState,
  sealPrivateNotesInStateSync,
  sealPrivateNotesInStateWithKey,
  setPlainOptOut,
  sortNotesList,
  StorageWriteResult,
  unsealPrivateNotesInState,
  withRecordedTombstones,
} from '../services/notesRepository';
import {
  clearAttachmentMemoryCache,
  collectReferencedBlobIds,
  configureAttachmentRuntime,
  loadAttachmentBytes,
  migrateLargeDataAttachmentsInNote,
  pruneOrphanedBlobs,
  rekeyStoredBlobs,
} from '../services/attachmentStore';
import {
  decryptLanBlobBytes,
  decryptTextWithKey,
  decryptWithPassphrase,
  encryptE2eeWorkspace,
  encryptE2eeWorkspaceWithKey,
  encryptLanBlobBytes,
  hashPasscode,
  isE2eeWorkspaceEnvelope,
  isHashedPasscode,
  verifyPasscodeHash,
} from '../services/cryptoService';
import { ParsedImportBundle, parseJsonBundle } from '../services/importService';
import { buildSampleMindMapData } from '../utils/mindMapLayout';
import { extractRichNoteText } from '../utils/noteText';
import {
  fetchLanMode,
  getCapacitorLanPlugin,
  LanConflictError,
  LanStatus,
  loginLan,
  logoutLan,
  pruneLanBlobs,
  pullLanBlob,
  pullLanWorkspace,
  pushLanBlob,
  pushLanWorkspace,
  resetHostLanPassword as resetHostLanPasswordApi,
  revokeAllLanSessions,
  SharedLanWorkspace,
  startLanServer,
  stopLanServer,
  updateLanPassword,
} from '../services/lanShareService';
import { pickNextNotebookColor } from '../constants/theme';

export type VaultMode = 'checking' | 'setup' | 'locked' | 'unlocked';

const LAN_CLIENT_RECOVERY_STORAGE_KEY = 'ls_lan_client_recovery_v1';
const MAX_LAN_RECOVERY_CHARS = 2_500_000;

function buildSafeLanRecoveryState(
  rawSnap: DatabaseState,
  cachedSeal: { key: Uint8Array; saltBase64: string; iterations: number } | null,
  pinToSeal: string | null
): DatabaseState {
  if (cachedSeal) {
    return sealPrivateNotesInStateWithKey(
      rawSnap,
      cachedSeal.key,
      cachedSeal.saltBase64,
      cachedSeal.iterations
    );
  }
  if (pinToSeal) {
    return sealPrivateNotesInStateSync(rawSnap, pinToSeal);
  }
  const keptNotes = rawSnap.notes.filter((n) => !n.isPrivate || isNoteAlreadySealed(n));
  const privateUnsealedIds = new Set(
    rawSnap.notes
      .filter((n) => n.isPrivate && !isNoteAlreadySealed(n))
      .map((n) => n.id)
  );
  return {
    ...rawSnap,
    notes: keptNotes,
    history: rawSnap.history.filter((h) => !privateUnsealedIds.has(h.noteId)),
  };
}

function saveLanClientRecoveryEncrypted(
  state: DatabaseState,
  baseNotes: Map<number, Note>,
  keyObj: { key: Uint8Array; saltBase64: string } | null
): void {
  if (!keyObj) return;
  try {
    const serializedPayload = JSON.stringify({
      savedAt: Date.now(),
      state,
      baseNotes: Array.from(baseNotes.entries()),
    });
    if (serializedPayload.length > MAX_LAN_RECOVERY_CHARS) return;
    const envelope = encryptE2eeWorkspaceWithKey(
      serializedPayload,
      keyObj.key,
      keyObj.saltBase64
    );
    const wrapped = JSON.stringify(envelope);
    if (wrapped.length > MAX_LAN_RECOVERY_CHARS) return;
    try {
      sessionStorage.setItem(LAN_CLIENT_RECOVERY_STORAGE_KEY, wrapped);
    } catch {
      // Ignore sessionStorage failures
    }
    try {
      localStorage.setItem(LAN_CLIENT_RECOVERY_STORAGE_KEY, wrapped);
    } catch {
      // Ignore localStorage quota failures
    }
  } catch {
    // Ignore serialization/encryption errors cleanly
  }
}

function clearLanClientRecoveryStorage(): void {
  try {
    sessionStorage.removeItem(LAN_CLIENT_RECOVERY_STORAGE_KEY);
  } catch {
    // Ignore
  }
  try {
    localStorage.removeItem(LAN_CLIENT_RECOVERY_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

async function loadLanClientRecoveryEncrypted(passphrase: string): Promise<{
  state: DatabaseState;
  baseNotes: Map<number, Note>;
} | null> {
  if (!passphrase) return null;
  let raw: string | null = null;
  try {
    raw =
      sessionStorage.getItem(LAN_CLIENT_RECOVERY_STORAGE_KEY) ||
      localStorage.getItem(LAN_CLIENT_RECOVERY_STORAGE_KEY);
  } catch {
    raw = null;
  }
  if (!raw) return null;
  try {
    const parsedEnv = JSON.parse(raw) as unknown;
    if (!isE2eeWorkspaceEnvelope(parsedEnv)) return null;
    const decrypted = await decryptWithPassphrase(parsedEnv, passphrase);
    decrypted.key.fill(0);
    const parsed = JSON.parse(decrypted.plaintext) as {
      state?: DatabaseState;
      baseNotes?: Array<[number, Note]>;
    };
    if (!parsed || !parsed.state || !Array.isArray(parsed.state.notes)) {
      return null;
    }
    const baseNotes = new Map<number, Note>();
    if (Array.isArray(parsed.baseNotes)) {
      for (const entry of parsed.baseNotes) {
        if (Array.isArray(entry) && typeof entry[0] === 'number' && entry[1]) {
          baseNotes.set(entry[0], entry[1]);
        }
      }
    }
    return { state: parsed.state, baseNotes };
  } catch {
    return null;
  }
}

export class PrivateSafeUnlockRequiredError extends Error {
  readonly requiredPasscodeHash?: string;

  constructor(requiredPasscodeHash?: string) {
    super('Unlock PrivateSafe to restore private notes securely.');
    this.name = 'PrivateSafeUnlockRequiredError';
    this.requiredPasscodeHash = requiredPasscodeHash;
  }
}

function hydrateDatabaseState(raw: DatabaseState): DatabaseState {
  const loaded = purgeOldTrashFromState(raw, 30);
  if (loaded.notebooks.length === 0 || loaded.notes.length === 0) {
    return loaded;
  }
  const nbById = new Map<number, Notebook>();
  loaded.notebooks.forEach((nb) => nbById.set(nb.id, nb));
  let changed = false;
  const syncedNotes = loaded.notes.map((n) => {
    if (n.notebookId !== null) {
      const nb = nbById.get(n.notebookId);
      if (nb && nb.colorHex && n.colorHex !== nb.colorHex) {
        changed = true;
        return { ...n, colorHex: nb.colorHex, notebookName: nb.name };
      }
    }
    return n;
  });
  return changed ? { ...loaded, notes: syncedNotes } : loaded;
}

const MERGEABLE_NOTE_FIELDS: Array<keyof Note> = [
  'title',
  'content',
  'type',
  'notebookId',
  'notebookName',
  'tagsCsv',
  'colorHex',
  'isPinned',
  'isFavorite',
  'isArchived',
  'isPrivate',
  'isInTrash',
  'trashedTimestamp',
  'checklistJson',
  'attachmentsJson',
  'sketchPath',
  'smartCardMetaJson',
  'tableDataJson',
  'codeBlocksJson',
  'blocksJson',
  'fontName',
  'fontSizeSp',
  'linkedNoteIds',
  'sealedPayload',
];

const SUBSTANTIVE_CONFLICT_FIELDS = new Set<keyof Note>([
  'title',
  'content',
  'checklistJson',
  'blocksJson',
  'tableDataJson',
  'codeBlocksJson',
]);

function sameFieldValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if ((a === undefined || a === null) && (b === undefined || b === null)) return true;
  if (typeof a !== 'object' && typeof b !== 'object') return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

function mergeTwoNotes(
  remoteNote: Note,
  localNote: Note,
  baseNote?: Note
): { merged: Note; losingConflictCopy: Note | null } {
  const localTime = Math.max(localNote.updatedTimestamp || 0, localNote.trashedTimestamp || 0);
  const remoteTime = Math.max(remoteNote.updatedTimestamp || 0, remoteNote.trashedTimestamp || 0);
  const localWinsTie = localTime >= remoteTime;

  if (!baseNote) {
    const winner = localWinsTie ? localNote : remoteNote;
    const loser = localWinsTie ? remoteNote : localNote;
    const contentDiffers =
      !isNoteAlreadySealed(winner) &&
      !isNoteAlreadySealed(loser) &&
      (winner.title !== loser.title ||
        winner.content !== loser.content ||
        winner.checklistJson !== loser.checklistJson ||
        (winner.blocksJson ?? null) !== (loser.blocksJson ?? null));
    return {
      merged: winner,
      losingConflictCopy: contentDiffers ? loser : null,
    };
  }

  // If either side is sealed while the other is sealed or modified, resolve cleanly by winner
  if (isNoteAlreadySealed(remoteNote) || isNoteAlreadySealed(localNote)) {
    return {
      merged: localWinsTie ? localNote : remoteNote,
      losingConflictCopy: null,
    };
  }

  const merged: Note = {
    ...(localWinsTie ? localNote : remoteNote),
    updatedTimestamp: Math.max(
      localNote.updatedTimestamp || 0,
      remoteNote.updatedTimestamp || 0
    ),
  };

  let hasSubstantiveConflict = false;
  for (const field of MERGEABLE_NOTE_FIELDS) {
    const baseVal = baseNote[field];
    const localVal = localNote[field];
    const remoteVal = remoteNote[field];
    const localChanged = !sameFieldValue(localVal, baseVal);
    const remoteChanged = !sameFieldValue(remoteVal, baseVal);

    if (localChanged && !remoteChanged) {
      (merged as unknown as Record<string, unknown>)[field] = localVal;
    } else if (!localChanged && remoteChanged) {
      (merged as unknown as Record<string, unknown>)[field] = remoteVal;
    } else if (localChanged && remoteChanged) {
      const pickLocal = localWinsTie;
      (merged as unknown as Record<string, unknown>)[field] = pickLocal ? localVal : remoteVal;
      if (!sameFieldValue(localVal, remoteVal) && SUBSTANTIVE_CONFLICT_FIELDS.has(field)) {
        hasSubstantiveConflict = true;
      }
    }
  }

  return {
    merged,
    losingConflictCopy: hasSubstantiveConflict
      ? localWinsTie
        ? remoteNote
        : localNote
      : null,
  };
}

function mergeTombstoneRecords(
  remoteTombstones?: DeletionTombstones,
  localTombstones?: DeletionTombstones
): DeletionTombstones | undefined {
  const remoteNorm = normalizeTombstones(remoteTombstones);
  const localNorm = normalizeTombstones(localTombstones);
  if (!remoteNorm && !localNorm) return undefined;
  const mergeMaps = (
    a?: Record<string, number>,
    b?: Record<string, number>
  ): Record<string, number> => {
    const out: Record<string, number> = { ...(a || {}) };
    if (b) {
      for (const [k, v] of Object.entries(b)) {
        out[k] = Math.max(out[k] || 0, v);
      }
    }
    return out;
  };
  return normalizeTombstones({
    notes: mergeMaps(remoteNorm?.notes, localNorm?.notes),
    notebooks: mergeMaps(remoteNorm?.notebooks, localNorm?.notebooks),
    tags: mergeMaps(remoteNorm?.tags, localNorm?.tags),
  });
}

function mergeDatabaseStates(
  remote: DatabaseState,
  local: DatabaseState,
  preferRemotePasscode = false,
  baseNotesById?: Map<number, Note>
): DatabaseState {
  const mergedTombstones = mergeTombstoneRecords(remote.tombstones, local.tombstones);
  const deletedNoteIds = new Set<number>(
    Object.keys(mergedTombstones?.notes || {})
      .map((k) => Number(k))
      .filter((n) => Number.isFinite(n) && n > 0)
  );
  const deletedNotebookIds = new Set<number>(
    Object.keys(mergedTombstones?.notebooks || {})
      .map((k) => Number(k))
      .filter((n) => Number.isFinite(n) && n > 0)
  );
  const deletedTagTimestamps: Record<string, number> = {
    ...(mergedTombstones?.tags || {}),
  };

  const noteById = new Map<number, Note>();
  const conflictBackupNotes: Note[] = [];
  remote.notes.forEach((n) => {
    if (!deletedNoteIds.has(n.id)) {
      noteById.set(n.id, n);
    }
  });
  local.notes.forEach((localNote) => {
    if (deletedNoteIds.has(localNote.id)) return;
    const remoteNote = noteById.get(localNote.id);
    if (!remoteNote) {
      noteById.set(localNote.id, localNote);
      return;
    }
    const { merged, losingConflictCopy } = mergeTwoNotes(
      remoteNote,
      localNote,
      baseNotesById?.get(localNote.id)
    );
    noteById.set(localNote.id, merged);
    if (losingConflictCopy) {
      conflictBackupNotes.push(losingConflictCopy);
    }
  });
  const tagByName = new Map<string, Tag>();
  const acceptTag = (t: Tag) => {
    const key = t.name.toLowerCase();
    const deletedAt = deletedTagTimestamps[key];
    if (deletedAt !== undefined) {
      if ((t.createdTimestamp || 0) <= deletedAt) {
        return;
      }
      delete deletedTagTimestamps[key];
    }
    const existing = tagByName.get(key);
    if (!existing || (t.createdTimestamp || 0) > (existing.createdTimestamp || 0)) {
      tagByName.set(key, t);
    }
  };
  remote.tags.forEach(acceptTag);
  local.tags.forEach(acceptTag);
  const mergedTags = Array.from(tagByName.values());

  const hasDeletedTags = Object.keys(deletedTagTimestamps).length > 0;
  const mergedNotes = Array.from(noteById.values())
    .map((n) => {
      if (isNoteAlreadySealed(n)) return n;
      let next = n;
      if (next.notebookId !== null && deletedNotebookIds.has(next.notebookId)) {
        next = {
          ...next,
          notebookId: null,
          notebookName: 'Uncategorized',
          colorHex: '#FFFFFF',
        };
      }
      if (hasDeletedTags && next.tagsCsv.trim()) {
        const parts = next.tagsCsv
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean);
        const kept = parts.filter((t) => {
          const deletedAt = deletedTagTimestamps[t.toLowerCase()];
          return deletedAt === undefined || (next.updatedTimestamp || 0) > deletedAt;
        });
        if (kept.length !== parts.length) {
          next = { ...next, tagsCsv: kept.join(', ') };
        }
      }
      return next;
    })
    .sort((a, b) => b.updatedTimestamp - a.updatedTimestamp);

  const notebookById = new Map<number, Notebook>();
  remote.notebooks.forEach((nb) => {
    if (!deletedNotebookIds.has(nb.id)) {
      notebookById.set(nb.id, nb);
    }
  });
  local.notebooks.forEach((nb) => {
    if (!deletedNotebookIds.has(nb.id) && !notebookById.has(nb.id)) {
      notebookById.set(nb.id, nb);
    }
  });
  const mergedNotebooks = Array.from(notebookById.values()).sort((a, b) =>
    a.orderIndex !== b.orderIndex ? a.orderIndex - b.orderIndex : a.id - b.id
  );

  const historyById = new Map<number, NoteHistory>();
  remote.history.forEach((h) => {
    if (!deletedNoteIds.has(h.noteId)) {
      historyById.set(h.id, h);
    }
  });
  local.history.forEach((h) => {
    if (!deletedNoteIds.has(h.noteId) && !historyById.has(h.id)) {
      historyById.set(h.id, h);
    }
  });
  const mergedHistory = Array.from(historyById.values()).sort(
    (a, b) => b.timestamp - a.timestamp
  );

  const resolvedPasscode = preferRemotePasscode
    ? remote.privateSafePasscode
    : remote.privateSafePasscode || local.privateSafePasscode;

  const hasMergedSealedNotes = mergedNotes.some(isNoteAlreadySealed);
  let mergedPendingOps: PendingNotebookOp[] | undefined;
  if (hasMergedSealedNotes) {
    const opByKey = new Map<string, PendingNotebookOp>();
    for (const op of [...(remote.pendingNotebookOps || []), ...(local.pendingNotebookOps || [])]) {
      const key = `${op.notebookId}:${op.action}:${op.timestamp}`;
      if (!opByKey.has(key)) {
        opByKey.set(key, op);
      }
    }
    const list = Array.from(opByKey.values()).sort((a, b) => a.timestamp - b.timestamp);
    if (list.length > 0) {
      mergedPendingOps = list;
    }
  }

  const finalTombstones = normalizeTombstones({
    notes: mergedTombstones?.notes || {},
    notebooks: mergedTombstones?.notebooks || {},
    tags: deletedTagTimestamps,
  });

  let combined: DatabaseState = hydrateDatabaseState({
    notes: mergedNotes,
    notebooks: mergedNotebooks,
    tags: mergedTags,
    history: mergedHistory,
    nextId: Math.max(remote.nextId || 1, local.nextId || 1),
    ...(resolvedPasscode ? { privateSafePasscode: resolvedPasscode } : {}),
    ...(mergedPendingOps ? { pendingNotebookOps: mergedPendingOps } : {}),
    ...(finalTombstones ? { tombstones: finalTombstones } : {}),
  });

  for (const conflictNote of conflictBackupNotes) {
    combined = appendHistorySnapshot(
      combined,
      conflictNote,
      'Merged LAN edit conflict backup'
    );
  }

  return combined;
}

interface NotesContextValue {
  settings: AppSettings;
  isDarkTheme: boolean;
  currentSection: NavSection;
  filterState: FilterState;
  isPrivateSafeUnlocked: boolean;
  allNotebooks: Notebook[];
  allTags: Tag[];
  rawNotes: Note[];
  filteredNotes: Note[];
  pinnedNotes: Note[];
  recentNotes: Note[];
  privateNotes: Note[];
  trashNotes: Note[];
  archivedNotes: Note[];
  toastMessage: string | null;
  dismissToast: () => void;
  emitToast: (message: string) => void;
  selectSection: (section: NavSection) => void;
  goBackSection: () => boolean;
  registerBackHandler: (handler: () => boolean) => () => void;
  invokeRegisteredBackHandler: () => boolean;
  registerPreFlushHandler: (handler: () => void) => () => void;
  updateSearchQuery: (query: string) => void;
  setNotebookFilter: (notebookId: number | null) => void;
  setTagFilter: (tag: string | null) => void;
  setTypeFilter: (type: NoteType | null) => void;
  setSortOrder: (sortOrder: NoteSortOrder) => void;
  toggleViewMode: () => void;
  getNoteById: (id: number) => Note | undefined;
  saveNote: (note: Partial<Note> & { id?: number }, options?: { skipHistory?: boolean }) => number;
  changeNoteColor: (noteId: number, colorHex: string) => void;
  togglePinNote: (noteId: number) => void;
  toggleFavoriteNote: (noteId: number) => void;
  moveNoteToTrash: (noteId: number) => void;
  moveNotesToTrash: (noteIds: number[]) => void;
  restoreNoteFromTrash: (noteId: number) => void;
  deleteNotePermanently: (noteId: number) => void;
  emptyTrash: () => void;
  duplicateNote: (noteId: number) => void;
  toggleArchiveNote: (noteId: number) => void;
  archiveNote: (noteId: number) => void;
  unarchiveNote: (noteId: number) => void;
  setNotePrivacy: (noteId: number, isPrivate: boolean) => void;
  createNotebook: (name: string, colorHex?: string) => number;
  renameNotebook: (notebook: Notebook, newName: string, newColorHex: string) => void;
  moveNotebookUp: (notebook: Notebook) => void;
  moveNotebookDown: (notebook: Notebook) => void;
  deleteNotebookWithAction: (
    notebookId: number,
    action: DeleteNotebookAction,
    targetNotebookId?: number | null,
    targetNotebookName?: string
  ) => void;
  deleteNotebooksWithAction: (
    notebookIds: number[],
    action: DeleteNotebookAction,
    targetNotebookId?: number | null,
    targetNotebookName?: string
  ) => void;
  deleteNotebook: (notebook: Notebook) => void;
  createTag: (name: string, colorHex: string) => void;
  deleteTag: (tagId: number) => void;
  deleteTags: (tagIds: number[]) => void;
  updateSettings: (newSettings: AppSettings) => void;
  mindMapPrefs: MindMapPrefs;
  updateMindMapPrefs: (
    updater: MindMapPrefs | ((prev: MindMapPrefs) => MindMapPrefs)
  ) => void;
  setPrivateSafePasscode: (
    passcode: string,
    options?: { keepLockState?: boolean }
  ) => void;
  verifyPrivateSafePasscode: (passcode: string) => boolean;
  unlockPrivateSafe: (passcode: string) => boolean;
  lockPrivateSafe: () => void;
  getHistoryForNote: (noteId: number) => NoteHistory[];
  revertNoteToHistory: (noteId: number, historyId: number) => Note | null;
  saveManualHistorySnapshot: (note: Partial<Note> & { id: number }, summary?: string) => void;
  restoreFullBackupJson: (jsonString: string) => number;
  seedSampleMindMapWorkspace: () => void;
  linkNotes: (noteIdA: number, noteIdB: number) => void;
  unlinkNotes: (noteIdA: number, noteIdB: number) => void;
  moveNoteToNotebook: (noteId: number, notebookId: number | null) => void;
  addSubItemToNote: (noteId: number, text: string) => void;
  lanModeReady: boolean;
  isLanClient: boolean;
  lanClientUnlocked: boolean;
  lanStatus: LanStatus | null;
  lanAuthenticated: boolean;
  lanLastSyncedAt: number | null;
  lanSyncError: string | null;
  hasPendingLanChanges: boolean;
  refreshLanStatus: () => Promise<void>;
  unlockLanClient: (password: string) => Promise<void>;
  lockLanClient: () => Promise<void>;
  unlockHostLanControls: (password: string) => Promise<void>;
  startHostLanServer: (password: string, port: number) => Promise<void>;
  stopHostLanServer: () => Promise<void>;
  resetHostLanPassword: () => Promise<void>;
  changeHostLanPassword: (newPassword: string) => Promise<void>;
  revokeAllLanClients: () => Promise<void>;
  syncLanNow: () => Promise<void>;
  vaultMode: VaultMode;
  vaultEncrypted: boolean;
  existingPlaintextCount: number;
  unlockVault: (password: string) => Promise<void>;
  setupVaultEncryption: (password: string) => Promise<void>;
  changeVaultPassword: (currentPassword: string, newPassword: string) => Promise<void>;
  skipVaultSetup: () => void;
  lockVaultNow: () => void;
}

const NotesContext = createContext<NotesContextValue | null>(null);

export function NotesProvider({ children }: { children: React.ReactNode }) {
  const [vaultEncrypted, setVaultEncrypted] = useState<boolean>(() => hasEncryptedVault());
  const [plainOptOutState, setPlainOptOutState] = useState<boolean>(() => isPlainOptOutSet());
  const [storageBootstrapped, setStorageBootstrapped] = useState<boolean>(false);
  const [vaultMode, setVaultMode] = useState<VaultMode>('checking');
  const vaultKeyRef = useRef<{ key: Uint8Array; saltBase64: string } | null>(null);
  const vaultEncryptedRef = useRef<boolean>(vaultEncrypted);
  vaultEncryptedRef.current = vaultEncrypted;
  const vaultModeRef = useRef<VaultMode>(vaultMode);
  vaultModeRef.current = vaultMode;

  const [db, setDb] = useState<DatabaseState>(() => createEmptyDatabaseState());
  const nextIdRef = useRef<number>(db.nextId);
  useEffect(() => {
    if (db.nextId > nextIdRef.current) {
      nextIdRef.current = db.nextId;
    }
  }, [db.nextId]);
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [mindMapPrefs, setMindMapPrefs] = useState<MindMapPrefs>(() =>
    hasEncryptedVault() ? { ...DEFAULT_MINDMAP_PREFS } : loadPlainMindMapPrefs()
  );
  const [currentSection, setCurrentSection] = useState<NavSection>('ALL_NOTES');
  const [filterState, setFilterState] = useState<FilterState>(() => ({
    searchQuery: '',
    selectedNotebookId: null,
    selectedTag: null,
    selectedType: null,
    viewMode: loadSettings().defaultNoteViewMode,
    sortOrder: { criteria: 'LAST_MODIFIED', direction: 'DESCENDING' },
  }));
  const [isPrivateSafeUnlocked, setIsPrivateSafeUnlocked] = useState(false);
  const isPrivateSafeUnlockedRef = useRef<boolean>(isPrivateSafeUnlocked);
  isPrivateSafeUnlockedRef.current = isPrivateSafeUnlocked;
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches
  );

  // Local Network (LAN) sharing & E2EE state (tokens & derived keys strictly kept in memory only)
  const [lanModeReady, setLanModeReady] = useState(() => Boolean(getCapacitorLanPlugin()));
  const [isLanClient, setIsLanClient] = useState(false);
  const isLanClientRef = useRef<boolean>(false);
  isLanClientRef.current = isLanClient;
  const [lanClientUnlocked, setLanClientUnlocked] = useState(false);
  const [lanStatus, setLanStatus] = useState<LanStatus | null>(null);
  const [lanToken, setLanToken] = useState<string | null>(null);
  const [lanLastSyncedAt, setLanLastSyncedAt] = useState<number | null>(null);
  const [lanSyncError, setLanSyncError] = useState<string | null>(null);
  const [hasPendingLanChanges, setHasPendingLanChanges] = useState<boolean>(false);
  const lanTokenRef = useRef<string | null>(lanToken);
  lanTokenRef.current = lanToken;
  const lanServerRunningRef = useRef<boolean>(false);
  lanServerRunningRef.current = Boolean(lanStatus?.serverRunning);
  const lastLanVersionRef = useRef<number>(0);
  const skipNextLanPushRef = useRef<boolean>(false);
  const lanPushQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const lanE2eePassphraseRef = useRef<string | null>(null);
  const lanE2eeKeyRef = useRef<{ key: Uint8Array; saltBase64: string } | null>(null);
  const uploadedLanBlobIdsRef = useRef<Set<string>>(new Set());
  const lastSyncedNotesByIdRef = useRef<Map<number, Note>>(new Map());
  const hasPendingLanChangesRef = useRef<boolean>(false);
  const lanSyncTimerRef = useRef<number | null>(null);
  const lastLanWarnAtRef = useRef<number>(0);
  const pendingReconnectRecoveryRef = useRef<{
    state: DatabaseState;
    baseNotes: Map<number, Note>;
  } | null>(null);
  const privatePinRef = useRef<string | null>(null);
  const privateSealKeyRef = useRef<{
    key: Uint8Array;
    saltBase64: string;
    iterations: number;
  } | null>(null);
  const lastVerifiedPinRef = useRef<{ pin: string; at: number } | null>(null);
  const dbRef = useRef<DatabaseState>(db);
  dbRef.current = db;
  const sectionHistoryRef = useRef<NavSection[]>([]);
  const currentSectionRef = useRef<NavSection>(currentSection);
  currentSectionRef.current = currentSection;
  const backHandlersRef = useRef<Array<{ id: number; handler: () => boolean }>>([]);
  const backHandlerSeqRef = useRef<number>(1);
  const preFlushHandlersRef = useRef<Array<{ id: number; fn: () => void }>>([]);
  const preFlushSeqRef = useRef<number>(1);
  const settingsRef = useRef<AppSettings>(settings);
  settingsRef.current = settings;
  const mindMapPrefsRef = useRef<MindMapPrefs>(mindMapPrefs);
  mindMapPrefsRef.current = mindMapPrefs;
  const lastQuotaWarnAtRef = useRef<number>(0);
  const pendingPersistTimerRef = useRef<number | null>(null);
  const pendingLockPersistRef = useRef<Promise<void> | null>(null);

  const commitDb = useCallback(
    (updater: DatabaseState | ((prev: DatabaseState) => DatabaseState)): DatabaseState => {
      const next = typeof updater === 'function' ? updater(dbRef.current) : updater;
      if (next !== dbRef.current) {
        dbRef.current = next;
      }
      setDb(next);
      return next;
    },
    []
  );

  const registerPreFlushHandler = useCallback((fn: () => void) => {
    const id = preFlushSeqRef.current++;
    preFlushHandlersRef.current.push({ id, fn });
    return () => {
      preFlushHandlersRef.current = preFlushHandlersRef.current.filter((item) => item.id !== id);
    };
  }, []);

  const clearPrivateSealKey = useCallback(() => {
    if (privateSealKeyRef.current) {
      privateSealKeyRef.current.key.fill(0);
      privateSealKeyRef.current = null;
    }
  }, []);

  const primePrivateSealKey = useCallback(
    async (pin: string) => {
      const cleanPin = (pin || '').trim();
      if (!cleanPin) {
        clearPrivateSealKey();
        return;
      }
      const derived = await derivePrivateSealKey(cleanPin);
      if (!derived) return;
      if (privatePinRef.current !== cleanPin) {
        derived.key.fill(0);
        return;
      }
      clearPrivateSealKey();
      privateSealKeyRef.current = derived;
    },
    [clearPrivateSealKey]
  );

  const recordSyncedBaseline = useCallback((notes: Note[]) => {
    const map = new Map<number, Note>();
    for (const n of notes) {
      map.set(n.id, { ...n });
    }
    lastSyncedNotesByIdRef.current = map;
  }, []);

  const scheduleOrphanBlobCleanup = useCallback((state: DatabaseState) => {
    const hasOpaqueSealedNote = state.notes.some(
      (n) => isNoteAlreadySealed(n) && !Array.isArray(n.sealedBlobIds)
    );
    if (hasOpaqueSealedNote) return;
    const referenced = collectReferencedBlobIds(state.notes, state.history);
    void pruneOrphanedBlobs(referenced);
    if (
      !isLanClientRef.current &&
      lanServerRunningRef.current &&
      (lanTokenRef.current || getCapacitorLanPlugin())
    ) {
      void pruneLanBlobs(Array.from(referenced), lanTokenRef.current).catch(() => undefined);
    }
  }, []);

  const migrateLegacyAttachmentsForState = useCallback(async (initialNotes: Note[]) => {
    if (isLanClientRef.current) return;
    const updates = new Map<number, { note: Note; origUpdated: number }>();
    for (const note of initialNotes) {
      if (isNoteAlreadySealed(note)) continue;
      if (
        (note.attachmentsJson && note.attachmentsJson.includes('data:')) ||
        (note.blocksJson && note.blocksJson.includes('data:')) ||
        (note.sketchPath && note.sketchPath.includes('data:'))
      ) {
        const migrated = await migrateLargeDataAttachmentsInNote(note);
        if (migrated !== note) {
          updates.set(note.id, { note: migrated, origUpdated: note.updatedTimestamp });
        }
      }
    }
    if (updates.size === 0) return;
    commitDb((prev) => {
      let changed = false;
      const nextNotes = prev.notes.map((n) => {
        const u = updates.get(n.id);
        if (u && n.updatedTimestamp === u.origUpdated) {
          changed = true;
          return u.note;
        }
        return n;
      });
      return changed ? { ...prev, notes: nextNotes } : prev;
    });
  }, [commitDb]);

  useEffect(() => {
    configureAttachmentRuntime({
      getVaultKey: () => vaultKeyRef.current?.key || null,
      fetchLanBlob: async (blobId: string) => {
        const tokenToUse = lanTokenRef.current;
        if (!tokenToUse) return null;
        const rawBytes = await pullLanBlob(blobId, tokenToUse);
        if (!rawBytes) return null;
        let plainBytes = rawBytes;
        if (lanE2eePassphraseRef.current || lanE2eeKeyRef.current) {
          plainBytes = await decryptLanBlobBytes(
            rawBytes,
            lanE2eeKeyRef.current,
            lanE2eePassphraseRef.current
          );
        }
        uploadedLanBlobIdsRef.current.add(blobId);
        return { mimeType: 'application/octet-stream', bytes: plainBytes };
      },
    });
  }, []);

  const reportStorageWriteResult = useCallback((result: StorageWriteResult) => {
    if (result.ok) return;
    const now = Date.now();
    if (now - lastQuotaWarnAtRef.current < 8000) return;
    lastQuotaWarnAtRef.current = now;
    setToastMessage(
      result.error ||
        'Device storage limit reached. Export a backup or remove very large attachments.'
    );
  }, []);

  // Bootstrap high-capacity IndexedDB storage and migrate any legacy localStorage data
  useEffect(() => {
    let cancelled = false;
    void inspectStorageBootstrap()
      .then((boot) => {
        if (cancelled) return;
        setSettings(boot.settings);
        setMindMapPrefs(boot.mindMapPrefs);
        setFilterState((prev) => ({
          ...prev,
          viewMode: boot.settings.defaultNoteViewMode,
        }));
        setPlainOptOutState(boot.plainOptOut);
        setVaultEncrypted(boot.vaultEncrypted);
        if (!boot.vaultEncrypted && !isLanClientRef.current) {
          const hydrated = hydrateDatabaseState(boot.initialDb);
          if (
            boot.settings.privateSafePasscode &&
            hydrated.privateSafePasscode !== boot.settings.privateSafePasscode
          ) {
            hydrated.privateSafePasscode = boot.settings.privateSafePasscode;
          }
          nextIdRef.current = Math.max(1, hydrated.nextId);
          commitDb(hydrated);
          void migrateLegacyAttachmentsForState(hydrated.notes);
          if (hydrated.notes.length < boot.initialDb.notes.length) {
            scheduleOrphanBlobCleanup(hydrated);
          }
        }
        setStorageBootstrapped(true);
      })
      .catch(() => {
        if (cancelled) return;
        setStorageBootstrapped(true);
      });
    return () => {
      cancelled = true;
    };
  }, [commitDb, migrateLegacyAttachmentsForState, scheduleOrphanBlobCleanup]);

  // Resolve initial local vault lock/setup state once LAN role and storage bootstrap are ready
  useEffect(() => {
    if (!lanModeReady || !storageBootstrapped) return;
    if (isLanClient) {
      setVaultMode('unlocked');
      return;
    }
    if (vaultKeyRef.current) {
      setVaultEncrypted(true);
      setVaultMode('unlocked');
      return;
    }
    if (vaultEncryptedRef.current) {
      setVaultEncrypted(true);
      setVaultMode('locked');
      return;
    }
    if (plainOptOutState) {
      setVaultEncrypted(false);
      setVaultMode('unlocked');
      return;
    }
    setVaultEncrypted(false);
    setVaultMode('setup');
  }, [lanModeReady, storageBootstrapped, isLanClient, plainOptOutState]);

  const flushLocalPersistence = useCallback(() => {
    for (const h of preFlushHandlersRef.current) {
      try {
        h.fn();
      } catch {
        // Ignore pre-flush handler errors
      }
    }
    if (pendingPersistTimerRef.current !== null) {
      window.clearTimeout(pendingPersistTimerRef.current);
      pendingPersistTimerRef.current = null;
    }
    if (!lanModeReady || !storageBootstrapped || isLanClient || vaultModeRef.current !== 'unlocked') {
      return;
    }
    const snapshot = dbRef.current;
    const pinToSeal = privatePinRef.current;
    const cachedSeal = privateSealKeyRef.current;

    const stateToPersist = pinToSeal
      ? cachedSeal
        ? sealPrivateNotesInStateWithKey(
            snapshot,
            cachedSeal.key,
            cachedSeal.saltBase64,
            cachedSeal.iterations
          )
        : sealPrivateNotesInStateSync(snapshot, pinToSeal)
      : snapshot;

    if (vaultEncryptedRef.current) {
      const activeKey = vaultKeyRef.current;
      if (activeKey) {
        const extras = {
          vaultSettings: settingsRef.current,
          mindMapPrefs: mindMapPrefsRef.current,
        };
        flushEncryptedVaultWithKeySync(
          stateToPersist,
          activeKey.key,
          activeKey.saltBase64,
          extras
        );
        void saveEncryptedVaultWithKeyAsync(
          stateToPersist,
          activeKey.key,
          activeKey.saltBase64,
          extras
        ).then(reportStorageWriteResult);
      }
      return;
    }
    flushDatabaseStateSync(stateToPersist);
    void saveDatabaseStateAsync(stateToPersist).then(reportStorageWriteResult);
  }, [lanModeReady, storageBootstrapped, isLanClient, reportStorageWriteResult]);

  // Persist plaintext database state locally in IndexedDB ONLY on host when unlocked and unencrypted
  useEffect(() => {
    if (
      !lanModeReady ||
      !storageBootstrapped ||
      isLanClient ||
      vaultMode !== 'unlocked' ||
      vaultEncrypted
    ) {
      return;
    }
    const snapshot = db;
    const pinToSeal = privatePinRef.current;
    const timer = window.setTimeout(() => {
      pendingPersistTimerRef.current = null;
      void (async () => {
        const cachedSeal = privateSealKeyRef.current;
        const stateToPersist = pinToSeal
          ? cachedSeal
            ? sealPrivateNotesInStateWithKey(
                snapshot,
                cachedSeal.key,
                cachedSeal.saltBase64,
                cachedSeal.iterations
              )
            : await sealPrivateNotesInState(snapshot, pinToSeal)
          : snapshot;
        const res = await saveDatabaseStateAsync(stateToPersist);
        reportStorageWriteResult(res);
      })();
    }, 50);
    pendingPersistTimerRef.current = timer;
    return () => {
      window.clearTimeout(timer);
      if (pendingPersistTimerRef.current === timer) {
        pendingPersistTimerRef.current = null;
      }
    };
  }, [
    db,
    lanModeReady,
    storageBootstrapped,
    isLanClient,
    vaultMode,
    vaultEncrypted,
    reportStorageWriteResult,
  ]);

  // Persist encrypted vault (DB + settings + MindMap prefs) when vault encryption is enabled
  useEffect(() => {
    if (
      !lanModeReady ||
      !storageBootstrapped ||
      isLanClient ||
      vaultMode !== 'unlocked' ||
      !vaultEncrypted
    ) {
      return;
    }
    const activeKey = vaultKeyRef.current;
    if (!activeKey) return;
    const snapshot = db;
    const vaultSettings = settings;
    const prefsSnapshot = mindMapPrefs;
    const pinToSeal = privatePinRef.current;
    const timer = window.setTimeout(() => {
      pendingPersistTimerRef.current = null;
      void (async () => {
        const cachedSeal = privateSealKeyRef.current;
        const stateToPersist = pinToSeal
          ? cachedSeal
            ? sealPrivateNotesInStateWithKey(
                snapshot,
                cachedSeal.key,
                cachedSeal.saltBase64,
                cachedSeal.iterations
              )
            : await sealPrivateNotesInState(snapshot, pinToSeal)
          : snapshot;
        const res = await saveEncryptedVaultWithKeyAsync(
          stateToPersist,
          activeKey.key,
          activeKey.saltBase64,
          {
            vaultSettings,
            mindMapPrefs: prefsSnapshot,
          }
        );
        reportStorageWriteResult(res);
      })();
    }, 50);
    pendingPersistTimerRef.current = timer;
    return () => {
      window.clearTimeout(timer);
      if (pendingPersistTimerRef.current === timer) {
        pendingPersistTimerRef.current = null;
      }
    };
  }, [
    db,
    settings,
    mindMapPrefs,
    lanModeReady,
    storageBootstrapped,
    isLanClient,
    vaultMode,
    vaultEncrypted,
    reportStorageWriteResult,
  ]);

  // Flush pending encrypted vault save before tab hides/unloads
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushLocalPersistence();
      }
    };
    window.addEventListener('pagehide', flushLocalPersistence);
    window.addEventListener('beforeunload', flushLocalPersistence);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', flushLocalPersistence);
      window.removeEventListener('beforeunload', flushLocalPersistence);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [flushLocalPersistence]);

  // Listen to OS color scheme
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const isDarkTheme = useMemo(() => {
    if (settings.themeMode === 'DARK') return true;
    if (settings.themeMode === 'LIGHT') return false;
    return systemPrefersDark;
  }, [settings.themeMode, systemPrefersDark]);

  // Apply .dark class and accent CSS variable on root
  useEffect(() => {
    const root = document.documentElement;
    if (isDarkTheme) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    root.style.setProperty('--ls-accent', settings.accentColorHex || '#7C4DFF');
  }, [isDarkTheme, settings.accentColorHex]);

  const performLockPrivateSafe = useCallback(
    (showToast: boolean) => {
      // Flush any unsaved dirty draft in NoteEditorScreen BEFORE locking & wiping editor state
      if (isPrivateSafeUnlockedRef.current) {
        for (const h of preFlushHandlersRef.current) {
          try {
            h.fn();
          } catch {
            // Ignore pre-flush handler errors
          }
        }
      }
      const pinToSeal = privatePinRef.current;
      const cachedSeal = privateSealKeyRef.current;
      privatePinRef.current = null;
      privateSealKeyRef.current = null;
      isPrivateSafeUnlockedRef.current = false;
      setIsPrivateSafeUnlocked(false);
      if (cachedSeal) {
        try {
          commitDb((prev) => {
            const sealed = sealPrivateNotesInStateWithKey(
              prev,
              cachedSeal.key,
              cachedSeal.saltBase64,
              cachedSeal.iterations
            );
            if (sealed !== prev) {
              skipNextLanPushRef.current = Boolean(lanTokenRef.current);
            }
            return sealed;
          });
        } finally {
          cachedSeal.key.fill(0);
        }
      } else if (pinToSeal) {
        void derivePrivateSealKey(pinToSeal).then((derived) => {
          if (!derived) return;
          try {
            if (isPrivateSafeUnlockedRef.current) return;
            commitDb((prev) => {
              if (isPrivateSafeUnlockedRef.current) return prev;
              const sealed = sealPrivateNotesInStateWithKey(
                prev,
                derived.key,
                derived.saltBase64,
                derived.iterations
              );
              if (sealed !== prev) {
                skipNextLanPushRef.current = Boolean(lanTokenRef.current);
              }
              return sealed;
            });
          } finally {
            derived.key.fill(0);
          }
        });
      }
      if (showToast) {
        setToastMessage('PrivateSafe locked');
      }
    },
    [commitDb]
  );

  // PrivateSafe auto-lock timer
  useEffect(() => {
    if (!isPrivateSafeUnlocked) return;
    const minutes = Math.max(1, settings.autoLockMinutes || 1);
    const timeoutMs = minutes * 60 * 1000;
    let timer = window.setTimeout(() => {
      performLockPrivateSafe(false);
    }, timeoutMs);

    const resetTimer = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        performLockPrivateSafe(false);
      }, timeoutMs);
    };

    window.addEventListener('pointerdown', resetTimer);
    window.addEventListener('keydown', resetTimer);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', resetTimer);
      window.removeEventListener('keydown', resetTimer);
    };
  }, [isPrivateSafeUnlocked, settings.autoLockMinutes, performLockPrivateSafe]);

  const emitToast = useCallback((message: string) => {
    setToastMessage(message);
  }, []);

  const dismissToast = useCallback(() => {
    setToastMessage(null);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const id = window.setTimeout(() => setToastMessage(null), 3200);
    return () => window.clearTimeout(id);
  }, [toastMessage]);

  const selectSection = useCallback((nextSection: NavSection) => {
    const cur = currentSectionRef.current;
    if (cur === nextSection) return;
    const hist = sectionHistoryRef.current;
    if (hist[hist.length - 1] !== cur) {
      hist.push(cur);
      if (hist.length > 25) {
        hist.shift();
      }
    }
    setCurrentSection(nextSection);
  }, []);

  const goBackSection = useCallback((): boolean => {
    const hist = sectionHistoryRef.current;
    while (hist.length > 0) {
      const prev = hist.pop()!;
      if (prev !== currentSectionRef.current) {
        setCurrentSection(prev);
        return true;
      }
    }
    if (currentSectionRef.current !== 'ALL_NOTES') {
      setCurrentSection('ALL_NOTES');
      return true;
    }
    return false;
  }, []);

  const registerBackHandler = useCallback((handler: () => boolean) => {
    const id = backHandlerSeqRef.current++;
    backHandlersRef.current.push({ id, handler });
    return () => {
      backHandlersRef.current = backHandlersRef.current.filter((item) => item.id !== id);
    };
  }, []);

  const invokeRegisteredBackHandler = useCallback((): boolean => {
    const handlers = backHandlersRef.current;
    for (let i = handlers.length - 1; i >= 0; i--) {
      try {
        if (handlers[i].handler()) {
          return true;
        }
      } catch {
        // Ignore handler errors
      }
    }
    return false;
  }, []);

  const allNotebooks = useMemo(
    () =>
      [...db.notebooks].sort((a, b) =>
        a.orderIndex !== b.orderIndex ? a.orderIndex - b.orderIndex : a.name.localeCompare(b.name)
      ),
    [db.notebooks]
  );

  const allTags = useMemo(
    () => [...db.tags].sort((a, b) => a.name.localeCompare(b.name)),
    [db.tags]
  );

  const rawNotes = useMemo(
    () =>
      sortNotesList(
        db.notes.filter((n) => !n.isInTrash && !n.isPrivate && !n.isArchived),
        { criteria: 'LAST_MODIFIED', direction: 'DESCENDING' }
      ),
    [db.notes]
  );

  const filteredNotes = useMemo(() => {
    const q = filterState.searchQuery.trim().toLowerCase();
    const filtered = rawNotes.filter((note) => {
      const richText = q ? extractRichNoteText(note, { includeAttachmentNames: true }).toLowerCase() : '';
      const matchesQuery =
        !q ||
        note.title.toLowerCase().includes(q) ||
        richText.includes(q) ||
        note.tagsCsv.toLowerCase().includes(q) ||
        note.notebookName.toLowerCase().includes(q);
      const matchesNotebook =
        filterState.selectedNotebookId === null ||
        note.notebookId === filterState.selectedNotebookId;
      const matchesTag =
        filterState.selectedTag === null ||
        note.tagsCsv
          .split(',')
          .map((t) => t.trim().toLowerCase())
          .includes(filterState.selectedTag.toLowerCase());
      const matchesType =
        filterState.selectedType === null || note.type === filterState.selectedType;
      return matchesQuery && matchesNotebook && matchesTag && matchesType;
    });
    return sortNotesList(filtered, filterState.sortOrder);
  }, [rawNotes, filterState]);

  const pinnedNotes = useMemo(
    () =>
      db.notes
        .filter((n) => !n.isInTrash && !n.isPrivate && !n.isArchived && n.isPinned)
        .sort((a, b) => b.updatedTimestamp - a.updatedTimestamp),
    [db.notes]
  );

  const recentNotes = useMemo(
    () =>
      db.notes
        .filter((n) => !n.isInTrash && !n.isPrivate && !n.isArchived)
        .sort((a, b) => b.updatedTimestamp - a.updatedTimestamp)
        .slice(0, 10),
    [db.notes]
  );

  const privateNotes = useMemo(
    () =>
      sortNotesList(
        db.notes.filter((n) => !n.isInTrash && n.isPrivate),
        { criteria: 'LAST_MODIFIED', direction: 'DESCENDING' }
      ),
    [db.notes]
  );

  const trashNotes = useMemo(
    () =>
      db.notes
        .filter((n) => n.isInTrash)
        .sort((a, b) => b.trashedTimestamp - a.trashedTimestamp),
    [db.notes]
  );

  const archivedNotes = useMemo(
    () =>
      db.notes
        .filter((n) => !n.isInTrash && !n.isPrivate && n.isArchived)
        .sort((a, b) => b.updatedTimestamp - a.updatedTimestamp),
    [db.notes]
  );

  const getNoteById = useCallback(
    (id: number) => db.notes.find((n) => n.id === id),
    [db.notes]
  );

  const saveNote = useCallback(
    (
      noteInput: Partial<Note> & { id?: number },
      options?: { skipHistory?: boolean }
    ): number => {
      const isCreating = !noteInput.id || noteInput.id === 0;
      if (
        isCreating &&
        noteInput.isPrivate &&
        settingsRef.current.privateSafePasscode &&
        !isPrivateSafeUnlockedRef.current
      ) {
        emitToast('Unlock PrivateSafe before creating private notes');
        return 0;
      }
      const allocatedId = isCreating ? nextIdRef.current++ : (noteInput.id as number);
      commitDb((prev) => {
        const now = Date.now();
        let nextState = prev;
        let finalNote: Note;

        if (isCreating) {
          if (
            noteInput.isPrivate &&
            settingsRef.current.privateSafePasscode &&
            !isPrivateSafeUnlockedRef.current
          ) {
            return prev;
          }
          const newId = Math.max(allocatedId, prev.nextId);
          nextIdRef.current = Math.max(nextIdRef.current, newId + 1);
          const targetNb =
            noteInput.notebookId !== null && noteInput.notebookId !== undefined
              ? prev.notebooks.find((nb) => nb.id === noteInput.notebookId)
              : undefined;
          finalNote = {
            id: newId,
            title: noteInput.title ?? '',
            content: noteInput.content ?? '',
            type: noteInput.type ?? 'TEXT',
            notebookId: targetNb ? targetNb.id : (noteInput.notebookId ?? null),
            notebookName: targetNb ? targetNb.name : (noteInput.notebookName ?? 'Uncategorized'),
            tagsCsv: noteInput.tagsCsv ?? '',
            colorHex: targetNb ? targetNb.colorHex : (noteInput.colorHex ?? '#FFFFFF'),
            isPinned: noteInput.isPinned ?? false,
            isFavorite: noteInput.isFavorite ?? false,
            isArchived: noteInput.isArchived ?? false,
            isPrivate: noteInput.isPrivate ?? false,
            isInTrash: noteInput.isInTrash ?? false,
            trashedTimestamp: noteInput.trashedTimestamp ?? 0,
            createdTimestamp: noteInput.createdTimestamp ?? now,
            updatedTimestamp: now,
            checklistJson: noteInput.checklistJson ?? '[]',
            attachmentsJson: noteInput.attachmentsJson ?? '[]',
            sketchPath: noteInput.sketchPath ?? null,
            smartCardMetaJson: noteInput.smartCardMetaJson ?? null,
            tableDataJson: noteInput.tableDataJson ?? null,
            codeBlocksJson: noteInput.codeBlocksJson ?? null,
            blocksJson: noteInput.blocksJson ?? null,
            fontName: noteInput.fontName ?? null,
            fontSizeSp: noteInput.fontSizeSp ?? null,
            linkedNoteIds: noteInput.linkedNoteIds ?? [],
          };
          nextState = {
            ...prev,
            notes: [finalNote, ...prev.notes],
            nextId: Math.max(prev.nextId + 1, newId + 1),
          };
        } else {
          const existing = prev.notes.find((n) => n.id === noteInput.id);
          if (!existing) return prev;
          if (
            (existing.isPrivate && !isPrivateSafeUnlockedRef.current) ||
            isNoteAlreadySealed(existing)
          ) {
            return prev;
          }
          const nextNotebookId =
            noteInput.notebookId !== undefined ? noteInput.notebookId : existing.notebookId;
          const targetNb =
            nextNotebookId !== null
              ? prev.notebooks.find((nb) => nb.id === nextNotebookId)
              : undefined;
          finalNote = {
            ...existing,
            ...noteInput,
            id: existing.id,
            notebookId: targetNb ? targetNb.id : nextNotebookId,
            notebookName: targetNb
              ? targetNb.name
              : noteInput.notebookName ?? existing.notebookName,
            colorHex: targetNb
              ? targetNb.colorHex
              : noteInput.colorHex ?? existing.colorHex,
            updatedTimestamp: now,
          };
          nextState = {
            ...prev,
            notes: prev.notes.map((n) => (n.id === existing.id ? finalNote : n)),
          };
        }

        const hasMeaningfulContent =
          Boolean(finalNote.title.trim()) ||
          Boolean(finalNote.content.trim()) ||
          finalNote.checklistJson !== '[]';
        const hasExistingHistory = nextState.history.some(
          (h) => h.noteId === finalNote.id
        );
        if (hasMeaningfulContent && (!options?.skipHistory || !hasExistingHistory)) {
          nextState = appendHistorySnapshot(
            nextState,
            finalNote,
            isCreating ? 'Created Note' : 'Saved Edits'
          );
        }

        // Sync any new tags in tagsCsv into tags table automatically if not present
        if (finalNote.tagsCsv.trim()) {
          const existingNames = new Set(nextState.tags.map((t) => t.name.toLowerCase()));
          let currentNextId = nextState.nextId;
          const addedTags: Tag[] = [];
          finalNote.tagsCsv.split(',').forEach((raw) => {
            const clean = raw.trim();
            if (clean && !existingNames.has(clean.toLowerCase())) {
              existingNames.add(clean.toLowerCase());
              addedTags.push({
                id: currentNextId++,
                name: clean,
                colorHex: '#FFB74D',
                noteCount: 1,
                createdTimestamp: now,
              });
            }
          });
          if (addedTags.length > 0) {
            nextState = {
              ...nextState,
              tags: [...nextState.tags, ...addedTags],
              nextId: currentNextId,
            };
          }
        }

        return nextState;
      });
      return allocatedId;
    },
    [commitDb]
  );

  const changeNoteColor = useCallback((noteId: number, colorHex: string) => {
    const target = dbRef.current.notes.find((n) => n.id === noteId);
    if (target?.isPrivate && !isPrivateSafeUnlockedRef.current) return;
    commitDb((prev) => ({
      ...prev,
      notes: prev.notes.map((n) =>
        n.id === noteId && (!n.isPrivate || isPrivateSafeUnlockedRef.current)
          ? { ...n, colorHex }
          : n
      ),
    }));
  }, [commitDb]);

  const togglePinNote = useCallback(
    (noteId: number) => {
      const target = dbRef.current.notes.find((n) => n.id === noteId);
      if (target?.isPrivate && !isPrivateSafeUnlockedRef.current) return;
      commitDb((prev) => ({
        ...prev,
        notes: prev.notes.map((n) =>
          n.id === noteId && (!n.isPrivate || isPrivateSafeUnlockedRef.current)
            ? { ...n, isPinned: !n.isPinned }
            : n
        ),
      }));
      emitToast('Note pinned status updated');
    },
    [commitDb, emitToast]
  );

  const toggleFavoriteNote = useCallback(
    (noteId: number) => {
      const target = dbRef.current.notes.find((n) => n.id === noteId);
      if (target?.isPrivate && !isPrivateSafeUnlockedRef.current) return;
      commitDb((prev) => ({
        ...prev,
        notes: prev.notes.map((n) =>
          n.id === noteId && (!n.isPrivate || isPrivateSafeUnlockedRef.current)
            ? { ...n, isFavorite: !n.isFavorite }
            : n
        ),
      }));
      emitToast('Note favorite status updated');
    },
    [commitDb, emitToast]
  );

  const moveNoteToTrash = useCallback(
    (noteId: number) => {
      const target = dbRef.current.notes.find((n) => n.id === noteId);
      if (target?.isPrivate && !isPrivateSafeUnlockedRef.current) {
        emitToast('Unlock PrivateSafe before modifying private notes');
        return;
      }
      commitDb((prev) => ({
        ...prev,
        notes: prev.notes.map((n) =>
          n.id === noteId && (!n.isPrivate || isPrivateSafeUnlockedRef.current)
            ? { ...n, isInTrash: true, trashedTimestamp: Date.now() }
            : n
        ),
      }));
      emitToast('Note moved to Trash');
    },
    [commitDb, emitToast]
  );

  const moveNotesToTrash = useCallback(
    (noteIds: number[]) => {
      if (noteIds.length === 0) return;
      const idSet = new Set(noteIds);
      const now = Date.now();
      commitDb((prev) => ({
        ...prev,
        notes: prev.notes.map((n) =>
          idSet.has(n.id) && (!n.isPrivate || isPrivateSafeUnlockedRef.current)
            ? { ...n, isInTrash: true, isPinned: false, trashedTimestamp: now }
            : n
        ),
      }));
      emitToast(
        noteIds.length === 1
          ? 'Note moved to Trash'
          : `Moved ${noteIds.length} notes to Trash`
      );
    },
    [commitDb, emitToast]
  );

  const restoreNoteFromTrash = useCallback(
    (noteId: number) => {
      const target = dbRef.current.notes.find((n) => n.id === noteId);
      if (target?.isPrivate && !isPrivateSafeUnlockedRef.current) {
        emitToast('Unlock PrivateSafe before restoring private notes');
        return;
      }
      commitDb((prev) => ({
        ...prev,
        notes: prev.notes.map((n) =>
          n.id === noteId && (!n.isPrivate || isPrivateSafeUnlockedRef.current)
            ? { ...n, isInTrash: false, trashedTimestamp: 0 }
            : n
        ),
      }));
      emitToast('Note restored from Trash');
    },
    [commitDb, emitToast]
  );

  const deleteNotePermanently = useCallback(
    (noteId: number) => {
      const target = dbRef.current.notes.find((n) => n.id === noteId);
      if (target?.isPrivate && !isPrivateSafeUnlockedRef.current) {
        emitToast('Unlock PrivateSafe before deleting private notes');
        return;
      }
      const next = commitDb((prev) => {
        const tombstones = withRecordedTombstones(prev.tombstones, { noteIds: [noteId] });
        return {
          ...prev,
          notes: prev.notes.filter((n) => n.id !== noteId),
          history: prev.history.filter((h) => h.noteId !== noteId),
          ...(tombstones ? { tombstones } : {}),
        };
      });
      window.setTimeout(() => scheduleOrphanBlobCleanup(next), 250);
      emitToast('Note permanently deleted');
    },
    [commitDb, emitToast, scheduleOrphanBlobCleanup]
  );

  const emptyTrash = useCallback(() => {
    if (
      !isPrivateSafeUnlockedRef.current &&
      dbRef.current.notes.some((n) => n.isInTrash && n.isPrivate)
    ) {
      emitToast('Unlock PrivateSafe before emptying private notes from Trash');
      return;
    }
    const next = commitDb((prev) => {
      const trashedIdList = prev.notes.filter((n) => n.isInTrash).map((n) => n.id);
      const trashedIds = new Set(trashedIdList);
      const tombstones = withRecordedTombstones(prev.tombstones, { noteIds: trashedIdList });
      return {
        ...prev,
        notes: prev.notes.filter((n) => !n.isInTrash),
        history: prev.history.filter((h) => !trashedIds.has(h.noteId)),
        ...(tombstones ? { tombstones } : {}),
      };
    });
    window.setTimeout(() => scheduleOrphanBlobCleanup(next), 250);
    emitToast('Trash emptied');
  }, [commitDb, emitToast, scheduleOrphanBlobCleanup]);

  const duplicateNote = useCallback(
    (noteId: number) => {
      const target = dbRef.current.notes.find((n) => n.id === noteId);
      if (target?.isPrivate && !isPrivateSafeUnlockedRef.current) return;
      commitDb((prev) => {
        const original = prev.notes.find((n) => n.id === noteId);
        if (!original || (original.isPrivate && !isPrivateSafeUnlockedRef.current)) return prev;
        const now = Date.now();
        const copy: Note = {
          ...original,
          id: prev.nextId,
          title: `${original.title || 'Untitled Note'} (Copy)`,
          createdTimestamp: now,
          updatedTimestamp: now,
        };
        return {
          ...prev,
          notes: [copy, ...prev.notes],
          nextId: prev.nextId + 1,
        };
      });
      emitToast('Note duplicated');
    },
    [commitDb, emitToast]
  );

  const toggleArchiveNote = useCallback(
    (noteId: number) => {
      const target = dbRef.current.notes.find((n) => n.id === noteId);
      if (target?.isPrivate && !isPrivateSafeUnlockedRef.current) return;
      commitDb((prev) => ({
        ...prev,
        notes: prev.notes.map((n) =>
          n.id === noteId && (!n.isPrivate || isPrivateSafeUnlockedRef.current)
            ? {
                ...n,
                isArchived: !n.isArchived,
                isPinned: false,
                updatedTimestamp: Date.now(),
              }
            : n
        ),
      }));
      emitToast('Note archive status updated');
    },
    [commitDb, emitToast]
  );

  const archiveNote = useCallback(
    (noteId: number) => {
      const target = dbRef.current.notes.find((n) => n.id === noteId);
      if (target?.isPrivate && !isPrivateSafeUnlockedRef.current) return;
      commitDb((prev) => ({
        ...prev,
        notes: prev.notes.map((n) =>
          n.id === noteId && (!n.isPrivate || isPrivateSafeUnlockedRef.current)
            ? { ...n, isArchived: true, isPinned: false, updatedTimestamp: Date.now() }
            : n
        ),
      }));
      emitToast('Note archived');
    },
    [commitDb, emitToast]
  );

  const unarchiveNote = useCallback(
    (noteId: number) => {
      const target = dbRef.current.notes.find((n) => n.id === noteId);
      if (target?.isPrivate && !isPrivateSafeUnlockedRef.current) return;
      commitDb((prev) => ({
        ...prev,
        notes: prev.notes.map((n) =>
          n.id === noteId && (!n.isPrivate || isPrivateSafeUnlockedRef.current)
            ? { ...n, isArchived: false, updatedTimestamp: Date.now() }
            : n
        ),
      }));
      emitToast('Note unarchived');
    },
    [commitDb, emitToast]
  );

  const setNotePrivacy = useCallback(
    (noteId: number, isPrivate: boolean) => {
      const target = dbRef.current.notes.find((n) => n.id === noteId);
      if (target?.isPrivate && !isPrivate && !isPrivateSafeUnlockedRef.current) {
        emitToast('Unlock PrivateSafe before removing a note from PrivateSafe');
        return;
      }
      if (isPrivate && !isPrivateSafeUnlockedRef.current) {
        if (isLanClientRef.current && !settingsRef.current.privateSafePasscode) {
          emitToast('PrivateSafe passcode must be set on the host device');
          return;
        }
        if (settingsRef.current.privateSafePasscode) {
          emitToast('Unlock PrivateSafe before moving a note to PrivateSafe');
          return;
        }
      }
      commitDb((prev) => ({
        ...prev,
        notes: prev.notes.map((n) => {
          if (n.id !== noteId) return n;
          if (n.isPrivate && !isPrivate && !isPrivateSafeUnlockedRef.current) return n;
          if (isPrivate && settingsRef.current.privateSafePasscode && !isPrivateSafeUnlockedRef.current) {
            return n;
          }
          return { ...n, isPrivate, updatedTimestamp: Date.now() };
        }),
      }));
      emitToast(isPrivate ? 'Note moved to PrivateSafe' : 'Note removed from PrivateSafe');
    },
    [commitDb, emitToast]
  );

  const createNotebook = useCallback(
    (name: string, colorHex?: string): number => {
      const allocatedId = nextIdRef.current++;
      commitDb((prev) => {
        const createdId = Math.max(allocatedId, prev.nextId);
        nextIdRef.current = Math.max(nextIdRef.current, createdId + 1);
        const resolvedColor =
          colorHex && colorHex.trim()
            ? colorHex.trim()
            : pickNextNotebookColor(prev.notebooks.map((item) => item.colorHex));
        const nb: Notebook = {
          id: createdId,
          name: name.trim(),
          colorHex: resolvedColor,
          iconName: 'folder',
          coverStyle: 'abstract_gradient',
          orderIndex: prev.notebooks.length,
          createdTimestamp: Date.now(),
        };
        return {
          ...prev,
          notebooks: [...prev.notebooks, nb],
          nextId: Math.max(prev.nextId + 1, createdId + 1),
        };
      });
      emitToast(`Notebook '${name.trim()}' created`);
      return allocatedId;
    },
    [commitDb, emitToast]
  );

  const renameNotebook = useCallback(
    (notebook: Notebook, newName: string, newColorHex: string) => {
      if (!newName.trim()) return;
      const trimmed = newName.trim();
      commitDb((prev) => {
        const hasSealed = prev.notes.some(isNoteAlreadySealed);
        const nextPendingOps = hasSealed
          ? [
              ...(prev.pendingNotebookOps || []),
              {
                notebookId: notebook.id,
                action: 'RENAME' as const,
                targetNotebookName: trimmed,
                targetColorHex: newColorHex,
                timestamp: Date.now(),
              },
            ]
          : prev.pendingNotebookOps;
        return {
          ...prev,
          notebooks: prev.notebooks.map((nb) =>
            nb.id === notebook.id ? { ...nb, name: trimmed, colorHex: newColorHex } : nb
          ),
          notes: prev.notes.map((n) =>
            n.notebookId === notebook.id
              ? { ...n, notebookName: trimmed, colorHex: newColorHex }
              : n
          ),
          ...(nextPendingOps && nextPendingOps.length > 0
            ? { pendingNotebookOps: nextPendingOps }
            : {}),
        };
      });
      emitToast(`Notebook updated to '${trimmed}'`);
    },
    [commitDb, emitToast]
  );

  const moveNotebookUp = useCallback((notebook: Notebook) => {
    commitDb((prev) => {
      const sorted = [...prev.notebooks].sort((a, b) => a.orderIndex - b.orderIndex);
      const idx = sorted.findIndex((n) => n.id === notebook.id);
      if (idx <= 0) return prev;
      const [moved] = sorted.splice(idx, 1);
      sorted.splice(idx - 1, 0, moved);
      return {
        ...prev,
        notebooks: sorted.map((nb, i) => ({ ...nb, orderIndex: i })),
      };
    });
  }, [commitDb]);

  const moveNotebookDown = useCallback((notebook: Notebook) => {
    commitDb((prev) => {
      const sorted = [...prev.notebooks].sort((a, b) => a.orderIndex - b.orderIndex);
      const idx = sorted.findIndex((n) => n.id === notebook.id);
      if (idx < 0 || idx >= sorted.length - 1) return prev;
      const [moved] = sorted.splice(idx, 1);
      sorted.splice(idx + 1, 0, moved);
      return {
        ...prev,
        notebooks: sorted.map((nb, i) => ({ ...nb, orderIndex: i })),
      };
    });
  }, [commitDb]);

  const deleteNotebookWithAction = useCallback(
    (
      notebookId: number,
      action: DeleteNotebookAction,
      targetNotebookId: number | null = null,
      targetNotebookName = 'Uncategorized'
    ) => {
      commitDb((prev) =>
        deleteNotebookWithActionInState(
          prev,
          notebookId,
          action,
          targetNotebookId,
          targetNotebookName
        )
      );
      setFilterState((prev) =>
        prev.selectedNotebookId === notebookId ? { ...prev, selectedNotebookId: null } : prev
      );
      emitToast('Notebook deleted successfully');
    },
    [commitDb, emitToast]
  );

  const deleteNotebooksWithAction = useCallback(
    (
      notebookIds: number[],
      action: DeleteNotebookAction,
      targetNotebookId: number | null = null,
      targetNotebookName = 'Uncategorized'
    ) => {
      if (notebookIds.length === 0) return;
      const idSet = new Set(notebookIds);
      commitDb((prev) =>
        deleteNotebooksBatchWithActionInState(
          prev,
          notebookIds,
          action,
          targetNotebookId,
          targetNotebookName
        )
      );
      setFilterState((prev) =>
        prev.selectedNotebookId !== null && idSet.has(prev.selectedNotebookId)
          ? { ...prev, selectedNotebookId: null }
          : prev
      );
      emitToast(
        notebookIds.length === 1
          ? 'Notebook deleted successfully'
          : `Deleted ${notebookIds.length} notebooks`
      );
    },
    [commitDb, emitToast]
  );

  const deleteNotebook = useCallback(
    (notebook: Notebook) => {
      deleteNotebookWithAction(notebook.id, 'MOVE_TO_UNCATEGORIZED');
    },
    [deleteNotebookWithAction]
  );

  const createTag = useCallback(
    (name: string, colorHex: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      commitDb((prev) => {
        const exists = prev.tags.some(
          (t) => t.name.toLowerCase() === trimmed.toLowerCase()
        );
        if (exists) return prev;
        const newTag: Tag = {
          id: prev.nextId,
          name: trimmed,
          colorHex,
          noteCount: 0,
          createdTimestamp: Date.now(),
        };
        let nextTombstones = prev.tombstones;
        if (nextTombstones?.tags?.[trimmed.toLowerCase()] !== undefined) {
          const remainingTags = { ...nextTombstones.tags };
          delete remainingTags[trimmed.toLowerCase()];
          nextTombstones = normalizeTombstones({ ...nextTombstones, tags: remainingTags });
        }
        return {
          ...prev,
          tags: [...prev.tags, newTag],
          nextId: prev.nextId + 1,
          tombstones: nextTombstones,
        };
      });
      emitToast(`Tag '${trimmed}' created`);
    },
    [commitDb, emitToast]
  );

  const deleteTags = useCallback(
    (tagIds: number[]) => {
      if (tagIds.length === 0) return;
      const idSet = new Set(tagIds);
      const deletedNames = new Set(
        dbRef.current.tags
          .filter((t) => idSet.has(t.id))
          .map((t) => t.name.toLowerCase())
      );
      commitDb((prev) => {
        const namesToRemove = new Set([
          ...deletedNames,
          ...prev.tags.filter((t) => idSet.has(t.id)).map((t) => t.name.toLowerCase()),
        ]);
        const tombstones = withRecordedTombstones(prev.tombstones, {
          tagNames: Array.from(namesToRemove),
        });
        return {
          ...prev,
          tags: prev.tags.filter((t) => !idSet.has(t.id)),
          notes: prev.notes.map((n) => {
            if (!n.tagsCsv.trim()) return n;
            const parts = n.tagsCsv
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean);
            const kept = parts.filter((t) => !namesToRemove.has(t.toLowerCase()));
            if (kept.length === parts.length) return n;
            return { ...n, tagsCsv: kept.join(', ') };
          }),
          ...(tombstones ? { tombstones } : {}),
        };
      });
      setFilterState((prev) =>
        prev.selectedTag && deletedNames.has(prev.selectedTag.toLowerCase())
          ? { ...prev, selectedTag: null }
          : prev
      );
      emitToast(
        tagIds.length === 1 ? 'Tag deleted' : `Deleted ${tagIds.length} tags`
      );
    },
    [commitDb, emitToast]
  );

  const deleteTag = useCallback(
    (tagId: number) => {
      deleteTags([tagId]);
    },
    [deleteTags]
  );

  const updateSettings = useCallback(
    (newSettings: AppSettings) => {
      const guardedInput = isLanClientRef.current
        ? {
            ...newSettings,
            privateSafePasscode: settingsRef.current.privateSafePasscode,
          }
        : newSettings;
      const normalized =
        guardedInput.privateSafePasscode && !isHashedPasscode(guardedInput.privateSafePasscode)
          ? {
              ...guardedInput,
              privateSafePasscode: hashPasscode(guardedInput.privateSafePasscode),
            }
          : guardedInput;
      settingsRef.current = normalized;
      setSettings(normalized);
      if (vaultEncryptedRef.current) {
        saveDisplayThemePref(normalized);
      } else if (!isLanClientRef.current) {
        const res = saveSettings(normalized);
        if (!res.ok) {
          reportStorageWriteResult(res);
          return;
        }
      }
      if (
        normalized.privateSafePasscode !== dbRef.current.privateSafePasscode &&
        !isLanClientRef.current
      ) {
        commitDb((prev) => ({
          ...prev,
          privateSafePasscode: normalized.privateSafePasscode || undefined,
        }));
      }
      emitToast('Settings updated');
    },
    [commitDb, emitToast, reportStorageWriteResult]
  );

  const updateMindMapPrefs = useCallback(
    (updater: MindMapPrefs | ((prev: MindMapPrefs) => MindMapPrefs)) => {
      setMindMapPrefs((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        mindMapPrefsRef.current = next;
        if (!vaultEncryptedRef.current && !isLanClientRef.current) {
          savePlainMindMapPrefs(next);
        }
        return next;
      });
    },
    []
  );

  const setPrivateSafePasscode = useCallback(
    (passcode: string, options?: { keepLockState?: boolean }) => {
      if (isLanClientRef.current && !settingsRef.current.privateSafePasscode) {
        emitToast('PrivateSafe passcode must be set on the host device');
        return;
      }
      const clean = passcode.trim();
      if (!clean) {
        emitToast('Passcode cannot be empty');
        return;
      }
      const previousPin =
        privatePinRef.current ||
        (lastVerifiedPinRef.current && Date.now() - lastVerifiedPinRef.current.at < 120_000
          ? lastVerifiedPinRef.current.pin
          : null);
      lastVerifiedPinRef.current = null;

      const hashed = hashPasscode(clean);
      setSettings((prev) => {
        const updated = { ...prev, privateSafePasscode: hashed };
        settingsRef.current = updated;
        if (!vaultEncryptedRef.current && !isLanClientRef.current) {
          const res = saveSettings(updated);
          if (!res.ok) {
            reportStorageWriteResult(res);
          }
        }
        return updated;
      });
      commitDb((prev) => ({ ...prev, privateSafePasscode: hashed }));
      clearPrivateSealKey();
      if (!options?.keepLockState) {
        isPrivateSafeUnlockedRef.current = true;
        setIsPrivateSafeUnlocked(true);
        privatePinRef.current = clean;
        void primePrivateSealKey(clean);
      } else {
        privatePinRef.current = isPrivateSafeUnlockedRef.current ? clean : null;
        if (isPrivateSafeUnlockedRef.current) {
          void primePrivateSealKey(clean);
        }
      }

      if (previousPin) {
        void (async () => {
          const snapshot = dbRef.current;
          const unsealedSnapshot = await unsealPrivateNotesInState(snapshot, previousPin);
          const unsealedById = new Map<number, Note>();
          for (const note of unsealedSnapshot.notes) {
            if (note.isPrivate && !isNoteAlreadySealed(note)) {
              unsealedById.set(note.id, note);
            }
          }
          const snapshotHistoryIds = new Set(snapshot.history.map((h) => h.id));
          const restoredHistories = unsealedSnapshot.history.filter(
            (h) => !snapshotHistoryIds.has(h.id)
          );
          const shouldReseal = Boolean(
            options?.keepLockState && !isPrivateSafeUnlockedRef.current
          );
          const sealKey = shouldReseal ? await derivePrivateSealKey(clean) : null;
          try {
            commitDb((prev) => {
              const nextNotes = prev.notes.map((n) => {
                const unlockedNote = unsealedById.get(n.id);
                return unlockedNote && isNoteAlreadySealed(n) ? unlockedNote : n;
              });
              const prevHistoryIds = new Set(prev.history.map((h) => h.id));
              const newHistories = restoredHistories.filter(
                (h) => !prevHistoryIds.has(h.id)
              );
              const mergedHistory =
                newHistories.length > 0
                  ? [...newHistories, ...prev.history].sort(
                      (a, b) => b.timestamp - a.timestamp
                    )
                  : prev.history;
              const stillHasSealed = nextNotes.some(isNoteAlreadySealed);
              let nextState: DatabaseState = {
                ...prev,
                notes: nextNotes,
                history: mergedHistory,
                privateSafePasscode: hashed,
                pendingNotebookOps: stillHasSealed ? prev.pendingNotebookOps : undefined,
              };
              if (sealKey && !isPrivateSafeUnlockedRef.current) {
                nextState = sealPrivateNotesInStateWithKey(
                  nextState,
                  sealKey.key,
                  sealKey.saltBase64,
                  sealKey.iterations
                );
              }
              return nextState;
            });
          } finally {
            sealKey?.key.fill(0);
          }
        })();
      }

      emitToast(
        options?.keepLockState ? 'PrivateSafe passcode updated' : 'PrivateSafe passcode set'
      );
    },
    [clearPrivateSealKey, commitDb, emitToast, primePrivateSealKey, reportStorageWriteResult]
  );

  const verifyPrivateSafePasscode = useCallback(
    (passcode: string): boolean => {
      if (isLanClientRef.current && !settingsRef.current.privateSafePasscode) {
        return false;
      }
      if (!settings.privateSafePasscode) return true;
      const ok = verifyPasscodeHash(passcode, settings.privateSafePasscode);
      if (ok) {
        lastVerifiedPinRef.current = { pin: passcode.trim(), at: Date.now() };
      }
      return ok;
    },
    [settings.privateSafePasscode]
  );

  const unlockPrivateSafe = useCallback(
    (passcode: string): boolean => {
      if (isLanClientRef.current && !settingsRef.current.privateSafePasscode) {
        emitToast('PrivateSafe passcode must be set on the host device');
        return false;
      }
      if (
        !settings.privateSafePasscode ||
        verifyPasscodeHash(passcode, settings.privateSafePasscode)
      ) {
        const cleanPin = passcode.trim();
        privatePinRef.current = cleanPin || null;
        clearPrivateSealKey();
        if (cleanPin) {
          void primePrivateSealKey(cleanPin);
        }
        isPrivateSafeUnlockedRef.current = true;
        setIsPrivateSafeUnlocked(true);
        if (cleanPin) {
          const snapshot = dbRef.current;
          void unsealPrivateNotesInState(snapshot, cleanPin).then((unsealedSnapshot) => {
            if (!isPrivateSafeUnlockedRef.current || unsealedSnapshot === snapshot) return;
            const unsealedById = new Map<number, Note>();
            for (const note of unsealedSnapshot.notes) {
              if (note.isPrivate && !isNoteAlreadySealed(note)) {
                unsealedById.set(note.id, note);
              }
            }
            const snapshotHistoryIds = new Set(snapshot.history.map((h) => h.id));
            const restoredHistories = unsealedSnapshot.history.filter(
              (h) => !snapshotHistoryIds.has(h.id)
            );
            let appliedState: DatabaseState | null = null;
            skipNextLanPushRef.current = Boolean(lanTokenRef.current);
            commitDb((prev) => {
              if (!isPrivateSafeUnlockedRef.current) return prev;
              let anyChanged = false;
              const nextNotes = prev.notes.map((n) => {
                const unlockedNote = unsealedById.get(n.id);
                if (!unlockedNote || !isNoteAlreadySealed(n)) return n;
                anyChanged = true;
                return unlockedNote;
              });
              const prevHistoryIds = new Set(prev.history.map((h) => h.id));
              const newHistories = restoredHistories.filter(
                (h) => !prevHistoryIds.has(h.id)
              );
              if (!anyChanged && newHistories.length === 0) {
                return prev;
              }
              const mergedHistory =
                newHistories.length > 0
                  ? [...newHistories, ...prev.history].sort(
                      (a, b) => b.timestamp - a.timestamp
                    )
                  : prev.history;
              const stillHasSealed = nextNotes.some(isNoteAlreadySealed);
              const nextState: DatabaseState = {
                ...prev,
                notes: nextNotes,
                history: mergedHistory,
                pendingNotebookOps: stillHasSealed ? prev.pendingNotebookOps : undefined,
              };
              appliedState = nextState;
              return nextState;
            });
            if (appliedState) {
              scheduleOrphanBlobCleanup(appliedState);
              if (lanTokenRef.current) {
                void uploadMissingLanBlobsRef.current(appliedState, lanTokenRef.current).catch(() => undefined);
              }
            } else {
              skipNextLanPushRef.current = false;
            }
          });
        }
        emitToast('PrivateSafe unlocked');
        return true;
      }
      emitToast('Incorrect PrivateSafe passcode');
      return false;
    },
    [
      clearPrivateSealKey,
      commitDb,
      emitToast,
      primePrivateSealKey,
      scheduleOrphanBlobCleanup,
      settings.privateSafePasscode,
    ]
  );

  const lockPrivateSafe = useCallback(() => {
    performLockPrivateSafe(true);
  }, [performLockPrivateSafe]);

  const getHistoryForNote = useCallback(
    (noteId: number) =>
      db.history
        .filter((h) => h.noteId === noteId)
        .sort((a, b) => b.timestamp - a.timestamp),
    [db.history]
  );

  const saveManualHistorySnapshot = useCallback(
    (noteInput: Partial<Note> & { id: number }, summary = 'Manual Snapshot') => {
      const existingTarget = dbRef.current.notes.find((n) => n.id === noteInput.id);
      if (existingTarget?.isPrivate && !isPrivateSafeUnlockedRef.current) return;
      commitDb((prev) => {
        const existing = prev.notes.find((n) => n.id === noteInput.id);
        if (existing?.isPrivate && !isPrivateSafeUnlockedRef.current) return prev;
        const targetNote: Note = existing
          ? { ...existing, ...noteInput }
          : {
              id: noteInput.id,
              title: noteInput.title ?? '',
              content: noteInput.content ?? '',
              type: noteInput.type ?? 'TEXT',
              notebookId: null,
              notebookName: 'Uncategorized',
              tagsCsv: noteInput.tagsCsv ?? '',
              colorHex: noteInput.colorHex ?? '#FFFFFF',
              isPinned: false,
              isFavorite: false,
              isArchived: false,
              isPrivate: false,
              isInTrash: false,
              trashedTimestamp: 0,
              createdTimestamp: Date.now(),
              updatedTimestamp: Date.now(),
              checklistJson: noteInput.checklistJson ?? '[]',
              attachmentsJson: noteInput.attachmentsJson ?? '[]',
              sketchPath: noteInput.sketchPath ?? null,
              smartCardMetaJson: noteInput.smartCardMetaJson ?? null,
              tableDataJson: noteInput.tableDataJson ?? null,
              codeBlocksJson: noteInput.codeBlocksJson ?? null,
              blocksJson: noteInput.blocksJson ?? null,
              fontName: null,
              fontSizeSp: null,
            };
        const snapshotId = prev.nextId;
        const snapshot: NoteHistory = {
          id: snapshotId,
          noteId: targetNote.id,
          timestamp: Date.now(),
          title: targetNote.title,
          content: targetNote.content,
          checklistJson: targetNote.checklistJson,
          attachmentsJson: compactAttachmentsForHistory(targetNote.attachmentsJson),
          sketchPath: targetNote.sketchPath ?? null,
          smartCardMetaJson: targetNote.smartCardMetaJson ?? null,
          tableDataJson: targetNote.tableDataJson ?? null,
          codeBlocksJson: targetNote.codeBlocksJson ?? null,
          blocksJson: compactBlocksForHistory(targetNote.blocksJson),
          tagsCsv: targetNote.tagsCsv,
          colorHex: targetNote.colorHex,
          fontName: targetNote.fontName,
          fontSizeSp: targetNote.fontSizeSp,
          changeSummary: summary,
        };
        return {
          ...prev,
          history: [snapshot, ...prev.history],
          nextId: snapshotId + 1,
        };
      });
      emitToast('Version snapshot saved');
    },
    [commitDb, emitToast]
  );

  const revertNoteToHistory = useCallback(
    (noteId: number, historyId: number): Note | null => {
      const existingTarget = dbRef.current.notes.find((n) => n.id === noteId);
      if (existingTarget?.isPrivate && !isPrivateSafeUnlockedRef.current) return null;
      let restoredResult: Note | null = null;
      commitDb((prev) => {
        const currentNote = prev.notes.find((n) => n.id === noteId);
        const historyItem = prev.history.find((h) => h.id === historyId);
        if (!currentNote || !historyItem) return prev;
        if (currentNote.isPrivate && !isPrivateSafeUnlockedRef.current) return prev;

        const withBackup = appendHistorySnapshot(prev, currentNote, 'Pre-restore Backup');
        const hasBlockSnapshot = historyItem.blocksJson !== undefined;
        const restoredNote: Note = {
          ...currentNote,
          title: historyItem.title,
          content: historyItem.content,
          checklistJson: historyItem.checklistJson,
          attachmentsJson: rehydrateHistoryAttachments(
            historyItem.attachmentsJson,
            currentNote.attachmentsJson
          ),
          sketchPath:
            historyItem.sketchPath !== undefined
              ? historyItem.sketchPath
              : currentNote.sketchPath,
          smartCardMetaJson:
            historyItem.smartCardMetaJson !== undefined
              ? historyItem.smartCardMetaJson
              : currentNote.smartCardMetaJson,
          tableDataJson:
            historyItem.tableDataJson !== undefined
              ? historyItem.tableDataJson
              : currentNote.tableDataJson,
          codeBlocksJson:
            historyItem.codeBlocksJson !== undefined
              ? historyItem.codeBlocksJson
              : currentNote.codeBlocksJson,
          blocksJson: hasBlockSnapshot
            ? rehydrateHistoryBlocks(
                historyItem.blocksJson,
                currentNote.blocksJson,
                currentNote.attachmentsJson
              )
            : null,
          tagsCsv: historyItem.tagsCsv,
          colorHex: historyItem.colorHex,
          fontName: historyItem.fontName,
          fontSizeSp: historyItem.fontSizeSp,
          updatedTimestamp: Date.now(),
        };
        restoredResult = restoredNote;
        return {
          ...withBackup,
          notes: withBackup.notes.map((n) => (n.id === noteId ? restoredNote : n)),
        };
      });
      if (restoredResult) {
        emitToast('Restored version from history');
      }
      return restoredResult;
    },
    [commitDb, emitToast]
  );

  const ingestParsedBundle = useCallback(
    (bundle: ParsedImportBundle, fallbackNotebookName: string): number => {
      const parsedNotes = bundle.notes;
      if (parsedNotes.length === 0 && bundle.notebooks.length === 0) return 0;

      commitDb((prev) => {
        let currentNextId = prev.nextId;
        const now = Date.now();

        const updatedNotebooks = [...prev.notebooks];
        const notebookByLowerName = new Map<string, Notebook>();
        updatedNotebooks.forEach((nb) => {
          notebookByLowerName.set(nb.name.trim().toLowerCase(), nb);
        });

        const ensureNotebook = (
          rawName: string,
          template?: Partial<Notebook>
        ): Notebook | null => {
          const cleanName = rawName.trim();
          if (!cleanName || cleanName.toLowerCase() === 'uncategorized') {
            return null;
          }
          const key = cleanName.toLowerCase();
          const existing = notebookByLowerName.get(key);
          if (existing) return existing;

          const created: Notebook = {
            id: currentNextId++,
            name: cleanName,
            colorHex:
              template?.colorHex ||
              pickNextNotebookColor(updatedNotebooks.map((item) => item.colorHex)),
            iconName: template?.iconName || 'folder',
            coverStyle: template?.coverStyle || 'abstract_gradient',
            orderIndex:
              typeof template?.orderIndex === 'number'
                ? template.orderIndex
                : updatedNotebooks.length,
            createdTimestamp: template?.createdTimestamp || now,
          };
          updatedNotebooks.push(created);
          notebookByLowerName.set(key, created);
          return created;
        };

        const templateByLowerName = new Map<string, Partial<Notebook>>();
        bundle.notebooks.forEach((nb) => {
          const cleanName = (nb.name || '').trim();
          if (!cleanName) return;
          templateByLowerName.set(cleanName.toLowerCase(), nb);
          ensureNotebook(cleanName, nb);
        });

        const oldIdToNewId = new Map<number, number>();
        const preAllocatedIds = parsedNotes.map((p) => {
          const newId = currentNextId++;
          if (typeof p.id === 'number') {
            oldIdToNewId.set(p.id, newId);
          }
          return newId;
        });

        const insertedNotes: Note[] = parsedNotes.map((p, idx) => {
          const desiredName = (p.notebookName || fallbackNotebookName || 'Uncategorized').trim();
          const nb = ensureNotebook(
            desiredName,
            templateByLowerName.get(desiredName.toLowerCase())
          );

          const remappedLinks = Array.isArray(p.linkedNoteIds)
            ? p.linkedNoteIds
                .map((oldId) => oldIdToNewId.get(oldId))
                .filter((id): id is number => typeof id === 'number')
            : [];

          return {
            id: preAllocatedIds[idx],
            title: p.title ?? 'Imported Note',
            content: p.content ?? '',
            type: p.type ?? 'TEXT',
            notebookId: nb ? nb.id : null,
            notebookName: nb ? nb.name : 'Uncategorized',
            tagsCsv: p.tagsCsv ?? 'Imported',
            colorHex: nb ? nb.colorHex : p.colorHex ?? '#FFFFFF',
            isPinned: Boolean(p.isPinned),
            isFavorite: Boolean(p.isFavorite),
            isArchived: Boolean(p.isArchived),
            isPrivate: Boolean(p.isPrivate),
            isInTrash: Boolean(p.isInTrash),
            trashedTimestamp: p.isInTrash ? p.trashedTimestamp || now : 0,
            createdTimestamp: p.createdTimestamp || now,
            updatedTimestamp: p.updatedTimestamp || now,
            checklistJson: p.checklistJson ?? '[]',
            attachmentsJson: p.attachmentsJson ?? '[]',
            sketchPath: p.sketchPath ?? null,
            smartCardMetaJson: p.smartCardMetaJson ?? null,
            tableDataJson: p.tableDataJson ?? null,
            codeBlocksJson: p.codeBlocksJson ?? null,
            blocksJson: p.blocksJson ?? null,
            fontName: p.fontName ?? null,
            fontSizeSp: p.fontSizeSp ?? null,
            linkedNoteIds: remappedLinks,
          };
        });

        const existingTagNames = new Set(prev.tags.map((t) => t.name.toLowerCase()));
        const addedTags: Tag[] = [];
        const addTagName = (rawName: string, colorHex = '#FFB74D') => {
          const clean = rawName.trim();
          if (!clean) return;
          const lower = clean.toLowerCase();
          if (existingTagNames.has(lower)) return;
          existingTagNames.add(lower);
          addedTags.push({
            id: currentNextId++,
            name: clean,
            colorHex,
            noteCount: 1,
            createdTimestamp: now,
          });
        };

        bundle.tags.forEach((t) => {
          if (t.name) addTagName(t.name, t.colorHex || '#FFB74D');
        });
        insertedNotes.forEach((n) => {
          if (n.tagsCsv) {
            n.tagsCsv.split(',').forEach((t) => addTagName(t));
          }
        });

        let nextState: DatabaseState = {
          ...prev,
          notebooks: updatedNotebooks,
          notes: [...insertedNotes, ...prev.notes],
          tags: [...prev.tags, ...addedTags],
          nextId: currentNextId,
        };

        for (const n of insertedNotes) {
          nextState = appendHistorySnapshot(nextState, n, 'Imported from file');
        }
        void migrateLegacyAttachmentsForState(insertedNotes);
        return nextState;
      });
      return parsedNotes.length;
    },
    [commitDb, migrateLegacyAttachmentsForState]
  );

  const restoreFullBackupJson = useCallback(
    (jsonString: string): number => {
      const bundle = parseJsonBundle(jsonString, 'Uncategorized');
      const localPasscode = settingsRef.current.privateSafePasscode;
      const backupPasscode = bundle.privateSafePasscode
        ? isHashedPasscode(bundle.privateSafePasscode)
          ? bundle.privateSafePasscode
          : hashPasscode(bundle.privateSafePasscode)
        : undefined;
      const hasUnsealedPrivateNotes = bundle.notes.some(
        (n) => Boolean(n.isPrivate) && !isNoteAlreadySealed(n as Note)
      );
      if (
        hasUnsealedPrivateNotes &&
        !isPrivateSafeUnlockedRef.current &&
        (localPasscode || backupPasscode)
      ) {
        throw new PrivateSafeUnlockRequiredError(localPasscode || backupPasscode);
      }
      if (!isLanClientRef.current && backupPasscode && !localPasscode) {
        const updatedSettings = {
          ...settingsRef.current,
          privateSafePasscode: backupPasscode,
        };
        settingsRef.current = updatedSettings;
        setSettings(updatedSettings);
        if (!vaultEncryptedRef.current) {
          const res = saveSettings(updatedSettings);
          reportStorageWriteResult(res);
        }
        commitDb((prev) => ({ ...prev, privateSafePasscode: backupPasscode }));
      }
      const count = ingestParsedBundle(bundle, 'Uncategorized');
      const privateCount = bundle.notes.filter((n) => n.isPrivate && !n.isInTrash).length;
      const trashedCount = bundle.notes.filter((n) => n.isInTrash).length;
      const extras: string[] = [];
      if (privateCount > 0) extras.push(`${privateCount} in PrivateSafe`);
      if (trashedCount > 0) extras.push(`${trashedCount} in Trash`);
      const suffix = extras.length > 0 ? ` (${extras.join(', ')})` : '';
      emitToast(`Restored ${count} note(s) with folders preserved${suffix}`);
      return count;
    },
    [commitDb, emitToast, ingestParsedBundle, reportStorageWriteResult]
  );

  const seedSampleMindMapWorkspace = useCallback(() => {
    const sampleGroups = buildSampleMindMapData();
    commitDb((prev) => {
      let nextId = prev.nextId;
      const now = Date.now();
      const createdNotebooks: Notebook[] = [];
      const createdNotes: Note[] = [];
      const existingTagNames = new Set(prev.tags.map((t) => t.name.toLowerCase()));
      const createdTags: Tag[] = [];

      sampleGroups.forEach((group, gIdx) => {
        const existingNb = prev.notebooks.find(
          (nb) => nb.name.toLowerCase() === group.notebookName.toLowerCase()
        );
        const nbId = existingNb ? existingNb.id : nextId++;
        if (!existingNb) {
          createdNotebooks.push({
            id: nbId,
            name: group.notebookName,
            colorHex: group.notebookColor,
            iconName: 'folder',
            coverStyle: 'abstract_gradient',
            orderIndex: prev.notebooks.length + gIdx,
            createdTimestamp: now,
          });
        }

        group.notes.forEach((item) => {
          const noteId = nextId++;
          createdNotes.push({
            id: noteId,
            title: item.title,
            content: item.content,
            type: item.type,
            notebookId: nbId,
            notebookName: group.notebookName,
            tagsCsv: item.tagsCsv,
            colorHex: existingNb ? existingNb.colorHex : group.notebookColor,
            isPinned: false,
            isFavorite: false,
            isArchived: false,
            isPrivate: false,
            isInTrash: false,
            trashedTimestamp: 0,
            createdTimestamp: now,
            updatedTimestamp: now,
            checklistJson: item.checklist ? JSON.stringify(item.checklist) : '[]',
            attachmentsJson: '[]',
            sketchPath: null,
            smartCardMetaJson: null,
            tableDataJson: null,
            fontName: null,
            fontSizeSp: null,
          });

          item.tagsCsv.split(',').forEach((rawTag) => {
            const clean = rawTag.trim();
            if (clean && !existingTagNames.has(clean.toLowerCase())) {
              existingTagNames.add(clean.toLowerCase());
              createdTags.push({
                id: nextId++,
                name: clean,
                colorHex: group.notebookColor,
                noteCount: 1,
                createdTimestamp: now,
              });
            }
          });
        });
      });

      return {
        ...prev,
        notebooks: [...prev.notebooks, ...createdNotebooks],
        notes: [...createdNotes, ...prev.notes],
        tags: [...prev.tags, ...createdTags],
        nextId,
      };
    });
    emitToast('Sample mind map workspace created');
  }, [commitDb, emitToast]);

  const linkNotes = useCallback(
    (noteIdA: number, noteIdB: number) => {
      if (!noteIdA || !noteIdB || noteIdA === noteIdB) return;
      commitDb((prev) => ({
        ...prev,
        notes: prev.notes.map((n) => {
          if (n.id === noteIdA) {
            const existing = n.linkedNoteIds || [];
            if (existing.includes(noteIdB)) return n;
            return {
              ...n,
              linkedNoteIds: [...existing, noteIdB],
              updatedTimestamp: Date.now(),
            };
          }
          if (n.id === noteIdB) {
            const existing = n.linkedNoteIds || [];
            if (existing.includes(noteIdA)) return n;
            return {
              ...n,
              linkedNoteIds: [...existing, noteIdA],
              updatedTimestamp: Date.now(),
            };
          }
          return n;
        }),
      }));
      emitToast('Notes connected on Mind Map');
    },
    [commitDb, emitToast]
  );

  const unlinkNotes = useCallback(
    (noteIdA: number, noteIdB: number) => {
      commitDb((prev) => ({
        ...prev,
        notes: prev.notes.map((n) => {
          if (n.id === noteIdA) {
            return {
              ...n,
              linkedNoteIds: (n.linkedNoteIds || []).filter((id) => id !== noteIdB),
              updatedTimestamp: Date.now(),
            };
          }
          if (n.id === noteIdB) {
            return {
              ...n,
              linkedNoteIds: (n.linkedNoteIds || []).filter((id) => id !== noteIdA),
              updatedTimestamp: Date.now(),
            };
          }
          return n;
        }),
      }));
      emitToast('Connection removed');
    },
    [commitDb, emitToast]
  );

  const moveNoteToNotebook = useCallback(
    (noteId: number, notebookId: number | null) => {
      commitDb((prev) => {
        const nb =
          notebookId !== null
            ? prev.notebooks.find((item) => item.id === notebookId)
            : null;
        const nextNotebookName = nb ? nb.name : 'Uncategorized';
        const nextNotebookId = nb ? nb.id : null;
        return {
          ...prev,
          notes: prev.notes.map((n) =>
            n.id === noteId
              ? {
                  ...n,
                  notebookId: nextNotebookId,
                  notebookName: nextNotebookName,
                  colorHex: nb ? nb.colorHex : '#FFFFFF',
                  updatedTimestamp: Date.now(),
                }
              : n
          ),
        };
      });
      emitToast('Note moved to branch');
    },
    [commitDb, emitToast]
  );

  const addSubItemToNote = useCallback(
    (noteId: number, text: string) => {
      const clean = text.trim();
      if (!clean) return;
      commitDb((prev) => ({
        ...prev,
        notes: prev.notes.map((n) => {
          if (n.id !== noteId) return n;

          let parsedChecklist: ChecklistItem[] = [];
          try {
            const parsed = JSON.parse(n.checklistJson || '[]');
            if (Array.isArray(parsed)) parsedChecklist = parsed;
          } catch {
            parsedChecklist = [];
          }

          let parsedBlocks: NoteBlock[] | null = null;
          if (n.blocksJson && n.blocksJson.trim()) {
            try {
              const rawBlocks = JSON.parse(n.blocksJson);
              if (Array.isArray(rawBlocks)) {
                parsedBlocks = rawBlocks as NoteBlock[];
              }
            } catch {
              parsedBlocks = null;
            }
          }

          const hasChecklistBlock = Boolean(
            parsedBlocks && parsedBlocks.some((b) => b.kind === 'CHECKLIST')
          );
          const isChecklistNote =
            n.type === 'CHECKLIST' || parsedChecklist.length > 0 || hasChecklistBlock;

          if (isChecklistNote) {
            const newItem: ChecklistItem = {
              id: crypto.randomUUID(),
              text: clean,
              isChecked: false,
              indentLevel: 0,
            };
            const nextChecklist = [...parsedChecklist, newItem];
            let nextBlocksJson = n.blocksJson ?? null;
            if (parsedBlocks) {
              let lastChecklistIdx = -1;
              for (let i = parsedBlocks.length - 1; i >= 0; i--) {
                if (parsedBlocks[i].kind === 'CHECKLIST') {
                  lastChecklistIdx = i;
                  break;
                }
              }
              const updatedBlocks = [...parsedBlocks];
              if (lastChecklistIdx >= 0) {
                const targetBlock = updatedBlocks[lastChecklistIdx] as Extract<
                  NoteBlock,
                  { kind: 'CHECKLIST' }
                >;
                updatedBlocks[lastChecklistIdx] = {
                  ...targetBlock,
                  items: [...targetBlock.items, newItem],
                };
              } else {
                updatedBlocks.push({
                  id: crypto.randomUUID(),
                  kind: 'CHECKLIST',
                  items: [newItem],
                });
              }
              nextBlocksJson = JSON.stringify(updatedBlocks);
            }
            return {
              ...n,
              checklistJson: JSON.stringify(nextChecklist),
              blocksJson: nextBlocksJson,
              updatedTimestamp: Date.now(),
            };
          }

          const nextContent = n.content.trim()
            ? `${n.content.trimEnd()}\n- ${clean}`
            : `- ${clean}`;
          let nextBlocksJson = n.blocksJson ?? null;
          if (parsedBlocks) {
            let lastTextIdx = -1;
            for (let i = parsedBlocks.length - 1; i >= 0; i--) {
              if (parsedBlocks[i].kind === 'TEXT') {
                lastTextIdx = i;
                break;
              }
            }
            const updatedBlocks = [...parsedBlocks];
            if (lastTextIdx >= 0) {
              const targetBlock = updatedBlocks[lastTextIdx] as Extract<
                NoteBlock,
                { kind: 'TEXT' }
              >;
              const existingText = targetBlock.text || '';
              updatedBlocks[lastTextIdx] = {
                ...targetBlock,
                text: existingText.trim()
                  ? `${existingText.trimEnd()}\n- ${clean}`
                  : `- ${clean}`,
              };
            } else {
              updatedBlocks.push({
                id: crypto.randomUUID(),
                kind: 'TEXT',
                text: `- ${clean}`,
              });
            }
            nextBlocksJson = JSON.stringify(updatedBlocks);
          }

          return {
            ...n,
            content: nextContent,
            blocksJson: nextBlocksJson,
            updatedTimestamp: Date.now(),
          };
        }),
      }));
      emitToast('Sub-item added to note');
    },
    [commitDb, emitToast]
  );

  const emitToastRef = useRef(emitToast);
  emitToastRef.current = emitToast;

  const refreshLanStatus = useCallback(async () => {
    try {
      const status = await fetchLanMode(lanToken);
      setLanStatus(status);
      setIsLanClient(status.isLanClient);
      if (status.isLanClient && !lanToken) {
        setLanClientUnlocked(false);
        setDb({ notes: [], notebooks: [], tags: [], history: [], nextId: 1 });
      }
      if (!status.isLanClient && status.hostAuthenticated) {
        lastLanVersionRef.current = Math.max(
          lastLanVersionRef.current,
          status.workspaceVersion || 0
        );
      }
    } catch {
      setIsLanClient(false);
      setLanStatus(null);
    } finally {
      setLanModeReady(true);
    }
  }, [lanToken]);

  // Initial LAN mode detection on startup
  useEffect(() => {
    void refreshLanStatus();
  }, [refreshLanStatus]);

  const syncPrivateSafePasscodeFromLan = useCallback((syncedDb: DatabaseState) => {
    const incomingPasscode =
      typeof syncedDb.privateSafePasscode === 'string'
        ? syncedDb.privateSafePasscode.trim()
        : '';
    if (isLanClientRef.current) {
      setSettings((prev) => {
        if ((prev.privateSafePasscode || '') === incomingPasscode) return prev;
        if (prev.privateSafePasscode !== incomingPasscode) {
          isPrivateSafeUnlockedRef.current = false;
          setIsPrivateSafeUnlocked(false);
        }
        const next = { ...prev, privateSafePasscode: incomingPasscode };
        settingsRef.current = next;
        return next;
      });
    } else if (incomingPasscode && !settingsRef.current.privateSafePasscode) {
      setSettings((prev) => {
        if (prev.privateSafePasscode) return prev;
        const next = { ...prev, privateSafePasscode: incomingPasscode };
        settingsRef.current = next;
        return next;
      });
    }
  }, []);

  const encryptWorkspaceForLan = useCallback(
    async (state: DatabaseState): Promise<SharedLanWorkspace> => {
      const effectivePasscode = isLanClientRef.current
        ? settingsRef.current.privateSafePasscode || undefined
        : state.privateSafePasscode || settingsRef.current.privateSafePasscode || undefined;
      const baseState: DatabaseState = effectivePasscode
        ? { ...state, privateSafePasscode: effectivePasscode }
        : (() => {
            const { privateSafePasscode: _omit, ...rest } = state;
            return rest as DatabaseState;
          })();
      const payloadState = privatePinRef.current
        ? await sealPrivateNotesInState(baseState, privatePinRef.current)
        : baseState;
      const json = JSON.stringify(payloadState);
      if (lanE2eeKeyRef.current) {
        return encryptE2eeWorkspaceWithKey(
          json,
          lanE2eeKeyRef.current.key,
          lanE2eeKeyRef.current.saltBase64
        );
      }
      if (lanE2eePassphraseRef.current) {
        const { envelope, key, saltBase64 } = await encryptE2eeWorkspace(
          json,
          lanE2eePassphraseRef.current
        );
        lanE2eeKeyRef.current = { key, saltBase64 };
        return envelope;
      }
      return payloadState;
    },
    []
  );

  const uploadMissingLanBlobs = useCallback(
    async (state: DatabaseState, tokenToUse: string) => {
      const blobIds = collectReferencedBlobIds(state.notes, state.history);
      if (blobIds.size === 0) return;

      const missingIds: string[] = [];
      for (const id of blobIds) {
        if (!uploadedLanBlobIdsRef.current.has(id)) {
          missingIds.push(id);
        }
      }
      if (missingIds.length === 0) return;

      if (!lanE2eeKeyRef.current && lanE2eePassphraseRef.current) {
        const derived = await encryptE2eeWorkspace('{}', lanE2eePassphraseRef.current);
        lanE2eeKeyRef.current = { key: derived.key, saltBase64: derived.saltBase64 };
      }
      const activeLanKey = lanE2eeKeyRef.current;

      for (const blobId of missingIds) {
        const loaded = await loadAttachmentBytes(
          `inkpad-blob://${blobId}`,
          'application/octet-stream',
          { skipMemoryCache: true }
        );
        if (!loaded) continue;
        const outgoingBytes = activeLanKey
          ? encryptLanBlobBytes(loaded.bytes, activeLanKey.key, activeLanKey.saltBase64)
          : loaded.bytes;
        await pushLanBlob(blobId, outgoingBytes, tokenToUse);
        uploadedLanBlobIdsRef.current.add(blobId);
      }
    },
    []
  );
  const uploadMissingLanBlobsRef = useRef(uploadMissingLanBlobs);
  uploadMissingLanBlobsRef.current = uploadMissingLanBlobs;

  const decryptWorkspaceFromLan = useCallback(
    async (payload: SharedLanWorkspace): Promise<DatabaseState | null> => {
      const hasE2eeConfig = Boolean(lanE2eeKeyRef.current || lanE2eePassphraseRef.current);
      if (isE2eeWorkspaceEnvelope(payload)) {
        let plaintext: string;
        if (lanE2eeKeyRef.current && payload.salt === lanE2eeKeyRef.current.saltBase64) {
          plaintext = decryptTextWithKey(payload, lanE2eeKeyRef.current.key);
        } else if (lanE2eePassphraseRef.current) {
          const decrypted = await decryptWithPassphrase(
            payload,
            lanE2eePassphraseRef.current
          );
          if (lanE2eeKeyRef.current && lanE2eeKeyRef.current.key !== decrypted.key) {
            lanE2eeKeyRef.current.key.fill(0);
          }
          lanE2eeKeyRef.current = {
            key: decrypted.key,
            saltBase64: decrypted.saltBase64,
          };
          plaintext = decrypted.plaintext;
        } else {
          throw new Error('LAN passphrase required to decrypt workspace');
        }
        const parsed = JSON.parse(plaintext) as DatabaseState;
        if (parsed && Array.isArray(parsed.notes)) {
          const hydrated = hydrateDatabaseState(parsed);
          if (isPrivateSafeUnlockedRef.current && privatePinRef.current) {
            return unsealPrivateNotesInState(hydrated, privatePinRef.current);
          }
          return hydrated;
        }
        return null;
      }
      if (hasE2eeConfig) {
        throw new Error('Rejected unencrypted LAN workspace while E2EE is active');
      }
      if (payload && typeof payload === 'object' && Array.isArray(payload.notes)) {
        const hydrated = hydrateDatabaseState(payload);
        if (isPrivateSafeUnlockedRef.current && privatePinRef.current) {
          return unsealPrivateNotesInState(hydrated, privatePinRef.current);
        }
        return hydrated;
      }
      return null;
    },
    []
  );

  // Android Capacitor native listener for incoming remote LAN workspace updates
  useEffect(() => {
    const cap = getCapacitorLanPlugin();
    if (!cap?.addListener) return;
    let cancelled = false;
    let removeFn: (() => Promise<void> | void) | null = null;
    try {
      const handleOrPromise = cap.addListener('workspaceUpdated', (data) => {
        try {
          const parsed = JSON.parse(data.workspaceJson) as SharedLanWorkspace;
          void decryptWorkspaceFromLan(parsed)
            .then((decrypted) => {
              if (!cancelled && decrypted) {
                const hasLocalPending =
                  hasPendingLanChangesRef.current || lanSyncTimerRef.current !== null;
                lastLanVersionRef.current = Math.max(lastLanVersionRef.current, data.version);
                recordSyncedBaseline(decrypted.notes);
                if (hasLocalPending) {
                  const merged = mergeDatabaseStates(
                    decrypted,
                    dbRef.current,
                    isLanClientRef.current,
                    lastSyncedNotesByIdRef.current
                  );
                  syncPrivateSafePasscodeFromLan(merged);
                  skipNextLanPushRef.current = false;
                  hasPendingLanChangesRef.current = true;
                  setHasPendingLanChanges(true);
                  commitDb(merged);
                } else {
                  skipNextLanPushRef.current = true;
                  syncPrivateSafePasscodeFromLan(decrypted);
                  commitDb(decrypted);
                }
                setLanLastSyncedAt(Date.now());
              }
            })
            .catch(() => undefined);
        } catch {
          // Ignore malformed payload
        }
      });
      void Promise.resolve(handleOrPromise)
        .then((handle) => {
          if (cancelled) {
            void handle?.remove?.();
          } else if (handle?.remove) {
            removeFn = handle.remove;
          }
        })
        .catch(() => undefined);
    } catch {
      // Ignore listener registration errors on unsupported WebViews
    }
    return () => {
      cancelled = true;
      if (removeFn) {
        try {
          void removeFn();
        } catch {
          // Ignore cleanup errors
        }
      }
    };
  }, [decryptWorkspaceFromLan, syncPrivateSafePasscodeFromLan, recordSyncedBaseline]);

  // Periodic polling for bidirectional sync while LAN sharing is active
  useEffect(() => {
    const activeSync =
      (isLanClient && lanClientUnlocked && Boolean(lanToken)) ||
      (!isLanClient && Boolean(lanStatus?.serverRunning) && Boolean(lanToken));

    if (!activeSync || !lanToken) return;

    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const status = await fetchLanMode(lanToken);
        if (cancelled) return;
        setLanStatus(status);
        if (status.workspaceVersion > lastLanVersionRef.current) {
          if (isLanClient || !getCapacitorLanPlugin()) {
            const pulled = await pullLanWorkspace(lanToken);
            if (cancelled) return;
            if (pulled.version > lastLanVersionRef.current && pulled.workspace) {
              const decrypted = await decryptWorkspaceFromLan(pulled.workspace);
              if (cancelled || !decrypted) return;
              if (pulled.version > lastLanVersionRef.current) {
                const hasLocalPending =
                  hasPendingLanChangesRef.current || lanSyncTimerRef.current !== null;
                lastLanVersionRef.current = pulled.version;
                recordSyncedBaseline(decrypted.notes);
                if (hasLocalPending) {
                  const merged = mergeDatabaseStates(
                    decrypted,
                    dbRef.current,
                    isLanClientRef.current,
                    lastSyncedNotesByIdRef.current
                  );
                  syncPrivateSafePasscodeFromLan(merged);
                  skipNextLanPushRef.current = false;
                  hasPendingLanChangesRef.current = true;
                  setHasPendingLanChanges(true);
                  commitDb(merged);
                } else {
                  skipNextLanPushRef.current = true;
                  syncPrivateSafePasscodeFromLan(decrypted);
                  commitDb(decrypted);
                }
                setLanLastSyncedAt(Date.now());
              }
            }
          }
        }
        if (hasPendingLanChangesRef.current) {
          await pushWithConflictMerge(dbRef.current, lanToken);
          if (!cancelled) {
            hasPendingLanChangesRef.current = false;
            setHasPendingLanChanges(false);
            clearLanClientRecoveryStorage();
            setLanSyncError(null);
            setLanLastSyncedAt(Date.now());
          }
        }
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : '';
        if (msg.includes('401') || msg.toLowerCase().includes('authentication')) {
          const beforeDb = dbRef.current;
          for (const h of preFlushHandlersRef.current) {
            try {
              h.fn();
            } catch {
              // Ignore pre-flush handler errors
            }
          }
          if (dbRef.current !== beforeDb) {
            hasPendingLanChangesRef.current = true;
            setHasPendingLanChanges(true);
          }
          if (isLanClient && hasPendingLanChangesRef.current) {
            const safeState = buildSafeLanRecoveryState(
              dbRef.current,
              privateSealKeyRef.current,
              privatePinRef.current
            );
            const baseNotesCopy = new Map(lastSyncedNotesByIdRef.current);
            pendingReconnectRecoveryRef.current = {
              state: safeState,
              baseNotes: baseNotesCopy,
            };
            saveLanClientRecoveryEncrypted(safeState, baseNotesCopy, lanE2eeKeyRef.current);
          }
          setLanToken(null);
          lanE2eePassphraseRef.current = null;
          if (lanE2eeKeyRef.current) {
            lanE2eeKeyRef.current.key.fill(0);
            lanE2eeKeyRef.current = null;
          }
          uploadedLanBlobIdsRef.current.clear();
          lastSyncedNotesByIdRef.current.clear();
          if (isLanClient) {
            const hadPending = hasPendingLanChangesRef.current;
            hasPendingLanChangesRef.current = false;
            setHasPendingLanChanges(false);
            setLanClientUnlocked(false);
            performLockPrivateSafe(false);
            commitDb(createEmptyDatabaseState());
            setLanSyncError(
              hadPending
                ? 'Session expired with unsaved edits. Reconnect to sync your changes.'
                : null
            );
            emitToastRef.current(
              hadPending
                ? 'LAN session expired — reconnect to sync your unsaved edits'
                : 'Local network session disconnected'
            );
          }
        } else if (hasPendingLanChangesRef.current) {
          setLanSyncError(msg || 'Local network sync paused — retrying automatically');
        }
      }
    }, 3000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [
    isLanClient,
    lanClientUnlocked,
    lanStatus?.serverRunning,
    lanToken,
    decryptWorkspaceFromLan,
    syncPrivateSafePasscodeFromLan,
    recordSyncedBaseline,
    performLockPrivateSafe,
    commitDb,
  ]);

  const pushWithConflictMerge = useCallback(
    (
      localState: DatabaseState,
      tokenToUse: string,
      options?: { keepalive?: boolean }
    ): Promise<number> => {
      const task = async (): Promise<number> => {
        let currentState = localState;
        let expected = lastLanVersionRef.current > 0 ? lastLanVersionRef.current : 1;

        for (let attempt = 0; attempt < 3; attempt++) {
          await uploadMissingLanBlobs(currentState, tokenToUse);
          const payload = await encryptWorkspaceForLan(currentState);
          try {
            const res = await pushLanWorkspace(payload, tokenToUse, expected, options);
            lastLanVersionRef.current = Math.max(lastLanVersionRef.current, res.version);
            recordSyncedBaseline(currentState.notes);
            return res.version;
          } catch (err) {
            if (!(err instanceof LanConflictError)) {
              throw err;
            }
            let remoteVersion = err.version;
            let remoteWorkspace = err.workspace;
            if (!remoteWorkspace) {
              const pulled = await pullLanWorkspace(tokenToUse);
              remoteVersion = pulled.version;
              remoteWorkspace = pulled.workspace;
            }
            if (!remoteWorkspace) {
              throw err;
            }
            const remoteDb = await decryptWorkspaceFromLan(remoteWorkspace);
            if (!remoteDb) {
              throw err;
            }
            const merged = mergeDatabaseStates(
              remoteDb,
              dbRef.current,
              isLanClientRef.current,
              lastSyncedNotesByIdRef.current
            );
            syncPrivateSafePasscodeFromLan(merged);
            skipNextLanPushRef.current = true;
            lastLanVersionRef.current = remoteVersion;
            recordSyncedBaseline(merged.notes);
            commitDb(merged);
            currentState = merged;
            expected = remoteVersion > 0 ? remoteVersion : 1;
          }
        }
        throw new Error('Workspace version conflict after retries');
      };

      const next = lanPushQueueRef.current.then(task, task);
      lanPushQueueRef.current = next.catch(() => undefined);
      return next;
    },
    [
      commitDb,
      decryptWorkspaceFromLan,
      encryptWorkspaceForLan,
      syncPrivateSafePasscodeFromLan,
      uploadMissingLanBlobs,
      recordSyncedBaseline,
    ]
  );

  // Debounced push of local workspace edits to LAN server (E2EE before leaving browser)
  useEffect(() => {
    const canPush =
      (isLanClient && lanClientUnlocked && Boolean(lanToken)) ||
      (!isLanClient &&
        vaultMode === 'unlocked' &&
        Boolean(lanStatus?.serverRunning) &&
        Boolean(lanToken));

    if (!canPush || !lanToken) return;
    if (skipNextLanPushRef.current) {
      skipNextLanPushRef.current = false;
      return;
    }

    hasPendingLanChangesRef.current = true;
    setHasPendingLanChanges(true);

    const timer = window.setTimeout(async () => {
      lanSyncTimerRef.current = null;
      try {
        await pushWithConflictMerge(dbRef.current, lanToken);
        hasPendingLanChangesRef.current = false;
        setHasPendingLanChanges(false);
        clearLanClientRecoveryStorage();
        setLanSyncError(null);
        setLanLastSyncedAt(Date.now());
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Local network sync failed';
        setLanSyncError(msg);
        const now = Date.now();
        if (now - lastLanWarnAtRef.current > 10_000) {
          lastLanWarnAtRef.current = now;
          emitToastRef.current('LAN sync failed — changes are queued to retry');
        }
      }
    }, 350);
    lanSyncTimerRef.current = timer;

    return () => {
      window.clearTimeout(timer);
      if (lanSyncTimerRef.current === timer) {
        lanSyncTimerRef.current = null;
      }
    };
  }, [
    db,
    isLanClient,
    lanClientUnlocked,
    lanStatus?.serverRunning,
    lanToken,
    vaultMode,
    pushWithConflictMerge,
  ]);

  // Flush pending LAN changes before tab hides/closes and warn LAN client on unsynced unload
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const activeToken = lanToken;
    const canPush =
      Boolean(activeToken) &&
      ((isLanClient && lanClientUnlocked) ||
        (!isLanClient && vaultMode === 'unlocked' && Boolean(lanStatus?.serverRunning)));
    if (!canPush || !activeToken) return;

    const flushPendingLan = () => {
      const beforeDb = dbRef.current;
      for (const h of preFlushHandlersRef.current) {
        try {
          h.fn();
        } catch {
          // Ignore pre-flush handler errors
        }
      }
      if (dbRef.current !== beforeDb) {
        hasPendingLanChangesRef.current = true;
        setHasPendingLanChanges(true);
      }
      if (lanSyncTimerRef.current !== null) {
        window.clearTimeout(lanSyncTimerRef.current);
        lanSyncTimerRef.current = null;
        hasPendingLanChangesRef.current = true;
      }
      if (!hasPendingLanChangesRef.current) return;
      if (isLanClientRef.current) {
        const safeState = buildSafeLanRecoveryState(
          dbRef.current,
          privateSealKeyRef.current,
          privatePinRef.current
        );
        saveLanClientRecoveryEncrypted(
          safeState,
          lastSyncedNotesByIdRef.current,
          lanE2eeKeyRef.current
        );
      }
      void pushWithConflictMerge(dbRef.current, activeToken, { keepalive: true })
        .then(() => {
          hasPendingLanChangesRef.current = false;
          setHasPendingLanChanges(false);
          clearLanClientRecoveryStorage();
          setLanSyncError(null);
          setLanLastSyncedAt(Date.now());
        })
        .catch(() => undefined);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingLan();
      }
    };

    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      flushPendingLan();
      if (isLanClient && hasPendingLanChangesRef.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };

    window.addEventListener('pagehide', flushPendingLan);
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', flushPendingLan);
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [isLanClient, lanClientUnlocked, lanStatus?.serverRunning, lanToken, vaultMode, pushWithConflictMerge]);

  const unlockLanClient = useCallback(
    async (password: string) => {
      const res = await loginLan(password);
      lanE2eePassphraseRef.current = password;
      if (lanE2eeKeyRef.current) {
        lanE2eeKeyRef.current.key.fill(0);
        lanE2eeKeyRef.current = null;
      }
      uploadedLanBlobIdsRef.current.clear();
      const memRecovery = pendingReconnectRecoveryRef.current;
      pendingReconnectRecoveryRef.current = null;
      const diskRecovery = memRecovery ? null : await loadLanClientRecoveryEncrypted(password);
      const recovery = memRecovery || diskRecovery;

      let mergedToPush: DatabaseState | null = null;
      if (res.workspace) {
        const decrypted = await decryptWorkspaceFromLan(res.workspace);
        if (decrypted) {
          if (recovery) {
            const merged = mergeDatabaseStates(
              decrypted,
              recovery.state,
              true,
              recovery.baseNotes
            );
            syncPrivateSafePasscodeFromLan(merged);
            skipNextLanPushRef.current = true;
            recordSyncedBaseline(decrypted.notes);
            commitDb(merged);
            mergedToPush = merged;
          } else {
            skipNextLanPushRef.current = true;
            syncPrivateSafePasscodeFromLan(decrypted);
            recordSyncedBaseline(decrypted.notes);
            commitDb(decrypted);
          }
        }
      } else if (recovery) {
        syncPrivateSafePasscodeFromLan(recovery.state);
        skipNextLanPushRef.current = true;
        commitDb(recovery.state);
        mergedToPush = recovery.state;
      }
      if (!lanE2eeKeyRef.current) {
        const derived = await encryptE2eeWorkspace('{}', password);
        lanE2eeKeyRef.current = { key: derived.key, saltBase64: derived.saltBase64 };
      }
      setLanToken(res.token);
      lastLanVersionRef.current = res.version || 1;
      setLanClientUnlocked(true);
      setLanSyncError(null);
      setLanLastSyncedAt(Date.now());
      if (mergedToPush) {
        hasPendingLanChangesRef.current = true;
        setHasPendingLanChanges(true);
        void pushWithConflictMerge(mergedToPush, res.token)
          .then(() => {
            hasPendingLanChangesRef.current = false;
            setHasPendingLanChanges(false);
            clearLanClientRecoveryStorage();
            setLanSyncError(null);
            setLanLastSyncedAt(Date.now());
            emitToast('Reconnected and synced your unsaved edits');
          })
          .catch(() => {
            setLanSyncError('Could not push recovered edits yet — retrying automatically');
          });
      }
      const status = await fetchLanMode(res.token).catch(() => null);
      if (status) setLanStatus(status);
    },
    [
      commitDb,
      decryptWorkspaceFromLan,
      emitToast,
      pushWithConflictMerge,
      syncPrivateSafePasscodeFromLan,
      recordSyncedBaseline,
    ]
  );

  const lockLanClient = useCallback(async () => {
    pendingReconnectRecoveryRef.current = null;
    clearLanClientRecoveryStorage();
    hasPendingLanChangesRef.current = false;
    setHasPendingLanChanges(false);
    setLanSyncError(null);
    if (lanToken) {
      await logoutLan(lanToken);
    }
    setLanToken(null);
    lanE2eePassphraseRef.current = null;
    if (lanE2eeKeyRef.current) {
      lanE2eeKeyRef.current.key.fill(0);
      lanE2eeKeyRef.current = null;
    }
    uploadedLanBlobIdsRef.current.clear();
    lastSyncedNotesByIdRef.current.clear();
    setLanClientUnlocked(false);
    performLockPrivateSafe(false);
    clearAttachmentMemoryCache();
    commitDb(createEmptyDatabaseState());
  }, [commitDb, lanToken, performLockPrivateSafe]);

  const unlockHostLanControls = useCallback(
    async (password: string) => {
      const res = await loginLan(password);
      lanE2eePassphraseRef.current = password;
      if (lanE2eeKeyRef.current) {
        lanE2eeKeyRef.current.key.fill(0);
        lanE2eeKeyRef.current = null;
      }
      uploadedLanBlobIdsRef.current.clear();
      const status = await fetchLanMode(res.token);
      let syncedVersion = res.version || status.workspaceVersion || 1;
      if (status.serverRunning && !getCapacitorLanPlugin()) {
        try {
          const pulled = await pullLanWorkspace(res.token);
          if (pulled.workspace) {
            const decrypted = await decryptWorkspaceFromLan(pulled.workspace);
            if (decrypted) {
              syncedVersion = pulled.version || syncedVersion;
              const merged = mergeDatabaseStates(
                decrypted,
                dbRef.current,
                false,
                lastSyncedNotesByIdRef.current
              );
              const hostHadLocalEdits =
                JSON.stringify(merged) !== JSON.stringify(decrypted);
              syncPrivateSafePasscodeFromLan(merged);
              recordSyncedBaseline(decrypted.notes);
              skipNextLanPushRef.current = !hostHadLocalEdits;
              if (hostHadLocalEdits) {
                hasPendingLanChangesRef.current = true;
                setHasPendingLanChanges(true);
              }
              commitDb(merged);
              setLanLastSyncedAt(Date.now());
            }
          }
        } catch {
          // Keep local state if remote workspace cannot be decrypted with this passcode
        }
      }
      lastLanVersionRef.current = syncedVersion;
      setLanToken(res.token);
      setLanStatus(status);
      emitToast('Local network controls unlocked');
    },
    [commitDb, decryptWorkspaceFromLan, emitToast, syncPrivateSafePasscodeFromLan, recordSyncedBaseline]
  );

  const startHostLanServer = useCallback(
    async (password: string, port: number) => {
      const effectivePassphrase = password.trim() || lanE2eePassphraseRef.current || '';
      if (!effectivePassphrase) {
        throw new Error('LAN password is required for end-to-end encryption.');
      }
      const prevPassphrase = lanE2eePassphraseRef.current;
      const prevKey = lanE2eeKeyRef.current;
      lanE2eePassphraseRef.current = effectivePassphrase;
      lanE2eeKeyRef.current = null;
      uploadedLanBlobIdsRef.current.clear();
      try {
        const encryptedWorkspace = await encryptWorkspaceForLan(dbRef.current);
        const { status, token } = await startLanServer({
          password: effectivePassphrase,
          port,
          workspace: encryptedWorkspace,
          token: lanToken,
        });
        const effectiveToken = token || lanToken || (getCapacitorLanPlugin() ? 'native-host' : null);
        if (token) setLanToken(token);
        lanServerRunningRef.current = Boolean(status.serverRunning);
        setLanStatus(status);
        lastLanVersionRef.current = status.workspaceVersion || 1;
        recordSyncedBaseline(dbRef.current.notes);
        if (effectiveToken) {
          void uploadMissingLanBlobs(dbRef.current, effectiveToken)
            .then(() => {
              scheduleOrphanBlobCleanup(dbRef.current);
            })
            .catch(() => undefined);
        }
        setLanLastSyncedAt(Date.now());
        emitToast(`HTTPS E2EE server started on port ${status.port}`);
      } catch (err) {
        const failedKey = lanE2eeKeyRef.current as {
          key: Uint8Array;
          saltBase64: string;
        } | null;
        if (failedKey && failedKey !== prevKey) {
          failedKey.key.fill(0);
        }
        lanE2eePassphraseRef.current = prevPassphrase;
        lanE2eeKeyRef.current = prevKey;
        throw err;
      }
    },
    [lanToken, emitToast, encryptWorkspaceForLan, uploadMissingLanBlobs, recordSyncedBaseline]
  );

  const stopHostLanServer = useCallback(async () => {
    const tokenToUse = lanToken || (getCapacitorLanPlugin() ? 'native-host' : '');
    if (!tokenToUse) {
      throw new Error('Unlock local network controls first');
    }
    const status = await stopLanServer(tokenToUse);
    setLanStatus(status);
    uploadedLanBlobIdsRef.current.clear();
    emitToast('Local network server stopped');
  }, [lanToken, emitToast]);

  const resetHostLanPassword = useCallback(async () => {
    const status = await resetHostLanPasswordApi();
    setLanStatus(status);
    setLanToken(null);
    lanE2eePassphraseRef.current = null;
    if (lanE2eeKeyRef.current) {
      lanE2eeKeyRef.current.key.fill(0);
      lanE2eeKeyRef.current = null;
    }
    uploadedLanBlobIdsRef.current.clear();
    lastSyncedNotesByIdRef.current.clear();
    emitToast('Saved local network password cleared');
  }, [emitToast]);

  const changeHostLanPassword = useCallback(
    async (newPassword: string) => {
      const tokenToUse = lanToken || (getCapacitorLanPlugin() ? 'native-host' : '');
      if (!tokenToUse) {
        throw new Error('Unlock local network controls first');
      }
      const prevPassphrase = lanE2eePassphraseRef.current;
      const prevKey = lanE2eeKeyRef.current;
      await updateLanPassword(newPassword, tokenToUse);
      lanE2eePassphraseRef.current = newPassword;
      lanE2eeKeyRef.current = null;
      uploadedLanBlobIdsRef.current.clear();
      try {
        await pushWithConflictMerge(dbRef.current, tokenToUse);
        const status = await fetchLanMode(tokenToUse);
        setLanStatus(status);
        emitToast('LAN password & E2EE key updated; old devices disconnected');
      } catch (err) {
        const failedKey = lanE2eeKeyRef.current as {
          key: Uint8Array;
          saltBase64: string;
        } | null;
        if (failedKey && failedKey !== prevKey) {
          failedKey.key.fill(0);
        }
        lanE2eePassphraseRef.current = prevPassphrase;
        lanE2eeKeyRef.current = prevKey;
        if (prevPassphrase) {
          await updateLanPassword(prevPassphrase, tokenToUse).catch(() => undefined);
        }
        throw err;
      }
    },
    [lanToken, emitToast, pushWithConflictMerge]
  );

  const revokeAllLanClients = useCallback(async () => {
    const tokenToUse = lanToken || (getCapacitorLanPlugin() ? 'native-host' : '');
    if (!tokenToUse) {
      throw new Error('Unlock local network controls first');
    }
    await revokeAllLanSessions(tokenToUse);
    const status = await fetchLanMode(tokenToUse);
    setLanStatus(status);
    emitToast('All remote devices disconnected');
  }, [lanToken, emitToast]);

  const syncLanNow = useCallback(async () => {
    const tokenToUse = lanToken || (getCapacitorLanPlugin() ? 'native-host' : '');
    if (!tokenToUse) return;
    try {
      await pushWithConflictMerge(dbRef.current, tokenToUse);
      hasPendingLanChangesRef.current = false;
      setHasPendingLanChanges(false);
      clearLanClientRecoveryStorage();
      setLanSyncError(null);
      setLanLastSyncedAt(Date.now());
      const status = await fetchLanMode(tokenToUse).catch(() => null);
      if (status) setLanStatus(status);
      emitToast('Encrypted notes synced on local network');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Local network sync failed';
      setLanSyncError(msg);
      emitToast(msg);
    }
  }, [lanToken, emitToast, pushWithConflictMerge]);

  const unlockVault = useCallback(
    async (password: string) => {
      if (pendingLockPersistRef.current) {
        await pendingLockPersistRef.current.catch(() => undefined);
      }
      const {
        state,
        vaultSettings,
        mindMapPrefs: unlockedPrefs,
        key,
        saltBase64,
        needsMigrationReseal,
      } = await loadEncryptedVault(password);
      const hydrated = hydrateDatabaseState(state);
      if (
        vaultSettings.privateSafePasscode &&
        hydrated.privateSafePasscode !== vaultSettings.privateSafePasscode
      ) {
        hydrated.privateSafePasscode = vaultSettings.privateSafePasscode;
      }
      vaultKeyRef.current = { key, saltBase64 };
      nextIdRef.current = Math.max(1, hydrated.nextId);
      setSettings(vaultSettings);
      setMindMapPrefs(unlockedPrefs);
      setFilterState((prev) => ({
        ...prev,
        viewMode: vaultSettings.defaultNoteViewMode,
      }));
      commitDb(hydrated);
      setVaultEncrypted(true);
      setVaultMode('unlocked');
      void migrateLegacyAttachmentsForState(hydrated.notes);
      if (hydrated.notes.length < state.notes.length) {
        scheduleOrphanBlobCleanup(hydrated);
      }
      if (needsMigrationReseal) {
        void saveEncryptedVaultWithKeyAsync(hydrated, key, saltBase64, {
          vaultSettings,
          mindMapPrefs: unlockedPrefs,
        }).then(reportStorageWriteResult);
      }
    },
    [commitDb, reportStorageWriteResult, migrateLegacyAttachmentsForState, scheduleOrphanBlobCleanup]
  );

  const setupVaultEncryption = useCallback(
    async (password: string) => {
      if (pendingLockPersistRef.current) {
        await pendingLockPersistRef.current.catch(() => undefined);
      }
      const currentState: DatabaseState =
        settingsRef.current.privateSafePasscode &&
        dbRef.current.privateSafePasscode !== settingsRef.current.privateSafePasscode
          ? {
              ...dbRef.current,
              privateSafePasscode: settingsRef.current.privateSafePasscode,
            }
          : dbRef.current;
      const stateToEncrypt = privatePinRef.current
        ? await sealPrivateNotesInState(currentState, privatePinRef.current)
        : currentState;
      const { key, saltBase64 } = await deriveVaultKeyMaterial(password);
      try {
        await rekeyStoredBlobs(null, key);
        const saveRes = await saveEncryptedVaultWithKeyAsync(stateToEncrypt, key, saltBase64, {
          vaultSettings: settingsRef.current,
          mindMapPrefs: mindMapPrefsRef.current,
        });
        if (!saveRes.ok) {
          await rekeyStoredBlobs(key, null).catch(() => undefined);
          throw new Error(saveRes.error || 'Failed to store encrypted vault locally.');
        }
      } catch (err) {
        key.fill(0);
        throw err;
      }
      if (vaultKeyRef.current && vaultKeyRef.current.key !== key) {
        vaultKeyRef.current.key.fill(0);
      }
      vaultKeyRef.current = { key, saltBase64 };
      setPlainOptOut(false);
      setPlainOptOutState(false);
      setVaultEncrypted(true);
      setVaultMode('unlocked');
      emitToast('Local AES-256-GCM encryption enabled');
    },
    [emitToast]
  );

  const changeVaultPassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      if (pendingLockPersistRef.current) {
        await pendingLockPersistRef.current.catch(() => undefined);
      }
      const wasEncrypted = vaultEncryptedRef.current;
      let oldKey: Uint8Array | null = null;
      if (wasEncrypted) {
        const verified = await loadEncryptedVault(currentPassword);
        oldKey = verified.key;
      }
      try {
        const stateToEncrypt = privatePinRef.current
          ? await sealPrivateNotesInState(dbRef.current, privatePinRef.current)
          : dbRef.current;
        const { key, saltBase64 } = await deriveVaultKeyMaterial(newPassword);
        try {
          await rekeyStoredBlobs(oldKey, key);
          const saveRes = await saveEncryptedVaultWithKeyAsync(stateToEncrypt, key, saltBase64, {
            vaultSettings: settingsRef.current,
            mindMapPrefs: mindMapPrefsRef.current,
          });
          if (!saveRes.ok) {
            await rekeyStoredBlobs(key, oldKey).catch(() => undefined);
            throw new Error(saveRes.error || 'Failed to store encrypted vault locally.');
          }
        } catch (err) {
          key.fill(0);
          throw err;
        }
        if (vaultKeyRef.current && vaultKeyRef.current.key !== key) {
          vaultKeyRef.current.key.fill(0);
        }
        vaultKeyRef.current = { key, saltBase64 };
      } finally {
        if (oldKey) {
          oldKey.fill(0);
        }
      }
      setPlainOptOut(false);
      setPlainOptOutState(false);
      setVaultEncrypted(true);
      setVaultMode('unlocked');
      emitToast(
        wasEncrypted
          ? 'Master password updated'
          : 'Local AES-256-GCM encryption enabled'
      );
    },
    [emitToast]
  );

  const skipVaultSetup = useCallback(() => {
    setPlainOptOut(true);
    setPlainOptOutState(true);
    setVaultEncrypted(false);
    setVaultMode('unlocked');
  }, []);

  const lockVaultNow = useCallback(() => {
    if (!vaultEncryptedRef.current) return;
    for (const h of preFlushHandlersRef.current) {
      try {
        h.fn();
      } catch {
        // Ignore pre-flush handler errors
      }
    }
    if (pendingPersistTimerRef.current !== null) {
      window.clearTimeout(pendingPersistTimerRef.current);
      pendingPersistTimerRef.current = null;
    }
    const wasUnlocked = vaultModeRef.current === 'unlocked';
    const activeKey = vaultKeyRef.current;
    vaultKeyRef.current = null;
    const dbSnapshot = dbRef.current;
    const pinToSeal = privatePinRef.current;
    const cachedSeal = privateSealKeyRef.current;
    const settingsSnapshot = settingsRef.current;
    const prefsSnapshot = mindMapPrefsRef.current;
    const displayThemePrefs = {
      themeMode: settingsSnapshot.themeMode,
      accentColorHex: settingsSnapshot.accentColorHex,
    };

    const sealedSyncState =
      wasUnlocked && activeKey && pinToSeal && cachedSeal
        ? sealPrivateNotesInStateWithKey(
            dbSnapshot,
            cachedSeal.key,
            cachedSeal.saltBase64,
            cachedSeal.iterations
          )
        : null;

    const prevLock = pendingLockPersistRef.current;
    let lockTask: Promise<void> | null = null;
    lockTask = (async () => {
      if (prevLock) {
        await prevLock.catch(() => undefined);
      }
      try {
        if (activeKey && wasUnlocked) {
          try {
            const stateToPersist = sealedSyncState
              ? sealedSyncState
              : pinToSeal
                ? await sealPrivateNotesInState(dbSnapshot, pinToSeal)
                : dbSnapshot;
            const res = await saveEncryptedVaultWithKeyAsync(
              stateToPersist,
              activeKey.key,
              activeKey.saltBase64,
              {
                vaultSettings: settingsSnapshot,
                mindMapPrefs: prefsSnapshot,
              }
            );
            reportStorageWriteResult(res);
          } finally {
            activeKey.key.fill(0);
          }
        } else if (activeKey) {
          activeKey.key.fill(0);
        }
        await clearPlaintextStorageOnLockAsync(displayThemePrefs);
      } finally {
        if (pendingLockPersistRef.current === lockTask) {
          pendingLockPersistRef.current = null;
        }
      }
    })();
    pendingLockPersistRef.current = lockTask;

    lanE2eePassphraseRef.current = null;
    if (lanE2eeKeyRef.current) {
      lanE2eeKeyRef.current.key.fill(0);
      lanE2eeKeyRef.current = null;
    }
    uploadedLanBlobIdsRef.current.clear();
    lastSyncedNotesByIdRef.current.clear();

    privatePinRef.current = null;
    clearPrivateSealKey();
    lastVerifiedPinRef.current = null;
    isPrivateSafeUnlockedRef.current = false;
    setIsPrivateSafeUnlocked(false);
    clearAttachmentMemoryCache();

    const emptyDb = createEmptyDatabaseState();
    commitDb(emptyDb);
    nextIdRef.current = 1;

    const resetPrefs = { ...DEFAULT_MINDMAP_PREFS };
    mindMapPrefsRef.current = resetPrefs;
    setMindMapPrefs(resetPrefs);

    setSettings((prev) => {
      const safeSettings: AppSettings = {
        ...DEFAULT_SETTINGS,
        themeMode: prev.themeMode,
        accentColorHex: prev.accentColorHex,
      };
      settingsRef.current = safeSettings;
      return safeSettings;
    });

    setFilterState({
      searchQuery: '',
      selectedNotebookId: null,
      selectedTag: null,
      selectedType: null,
      viewMode: DEFAULT_SETTINGS.defaultNoteViewMode,
      sortOrder: { criteria: 'LAST_MODIFIED', direction: 'DESCENDING' },
    });
    sectionHistoryRef.current = [];
    setCurrentSection('ALL_NOTES');
    setToastMessage(null);
    setVaultMode('locked');
  }, [clearPrivateSealKey, commitDb, reportStorageWriteResult]);

  // Master Vault inactivity auto-lock timer
  useEffect(() => {
    if (isLanClient || !vaultEncrypted || vaultMode !== 'unlocked') return;
    const minutes = settings.vaultAutoLockMinutes ?? 0;
    if (minutes <= 0) return;
    const timeoutMs = minutes * 60 * 1000;
    let timer = window.setTimeout(() => {
      lockVaultNow();
    }, timeoutMs);

    const resetTimer = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        lockVaultNow();
      }, timeoutMs);
    };

    window.addEventListener('pointerdown', resetTimer);
    window.addEventListener('keydown', resetTimer);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', resetTimer);
      window.removeEventListener('keydown', resetTimer);
    };
  }, [isLanClient, vaultEncrypted, vaultMode, settings.vaultAutoLockMinutes, lockVaultNow]);

  const value: NotesContextValue = {
    settings,
    isDarkTheme,
    currentSection,
    filterState,
    isPrivateSafeUnlocked,
    allNotebooks,
    allTags,
    rawNotes,
    filteredNotes,
    pinnedNotes,
    recentNotes,
    privateNotes,
    trashNotes,
    archivedNotes,
    toastMessage,
    dismissToast,
    emitToast,
    selectSection,
    goBackSection,
    registerBackHandler,
    invokeRegisteredBackHandler,
    registerPreFlushHandler,
    updateSearchQuery: (query) =>
      setFilterState((prev) => ({ ...prev, searchQuery: query })),
    setNotebookFilter: (notebookId) =>
      setFilterState((prev) => ({ ...prev, selectedNotebookId: notebookId })),
    setTagFilter: (tag) =>
      setFilterState((prev) => ({ ...prev, selectedTag: tag })),
    setTypeFilter: (type) =>
      setFilterState((prev) => ({ ...prev, selectedType: type })),
    setSortOrder: (sortOrder) =>
      setFilterState((prev) => ({ ...prev, sortOrder })),
    toggleViewMode: () =>
      setFilterState((prev) => ({
        ...prev,
        viewMode: prev.viewMode === 'GRID' ? 'LIST' : 'GRID',
      })),
    getNoteById,
    saveNote,
    changeNoteColor,
    togglePinNote,
    toggleFavoriteNote,
    moveNoteToTrash,
    moveNotesToTrash,
    restoreNoteFromTrash,
    deleteNotePermanently,
    emptyTrash,
    duplicateNote,
    toggleArchiveNote,
    archiveNote,
    unarchiveNote,
    setNotePrivacy,
    createNotebook,
    renameNotebook,
    moveNotebookUp,
    moveNotebookDown,
    deleteNotebookWithAction,
    deleteNotebooksWithAction,
    deleteNotebook,
    createTag,
    deleteTag,
    deleteTags,
    updateSettings,
    mindMapPrefs,
    updateMindMapPrefs,
    setPrivateSafePasscode,
    verifyPrivateSafePasscode,
    unlockPrivateSafe,
    lockPrivateSafe,
    getHistoryForNote,
    revertNoteToHistory,
    saveManualHistorySnapshot,
    restoreFullBackupJson,
    seedSampleMindMapWorkspace,
    linkNotes,
    unlinkNotes,
    moveNoteToNotebook,
    addSubItemToNote,
    lanModeReady,
    isLanClient,
    lanClientUnlocked,
    lanStatus,
    lanAuthenticated: Boolean(lanToken) || Boolean(getCapacitorLanPlugin()),
    lanLastSyncedAt,
    lanSyncError,
    hasPendingLanChanges,
    refreshLanStatus,
    unlockLanClient,
    lockLanClient,
    unlockHostLanControls,
    startHostLanServer,
    stopHostLanServer,
    resetHostLanPassword,
    changeHostLanPassword,
    revokeAllLanClients,
    syncLanNow,
    vaultMode,
    vaultEncrypted,
    existingPlaintextCount: !vaultEncrypted ? db.notes.length : 0,
    unlockVault,
    setupVaultEncryption,
    changeVaultPassword,
    skipVaultSetup,
    lockVaultNow,
  };

  return <NotesContext.Provider value={value}>{children}</NotesContext.Provider>;
}

export function useNotes(): NotesContextValue {
  const ctx = useContext(NotesContext);
  if (!ctx) throw new Error('useNotes must be used within NotesProvider');
  return ctx;
}
