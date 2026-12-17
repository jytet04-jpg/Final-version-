import React, { useEffect, useRef, useState } from 'react';
import {
  Download,
  Eye,
  EyeOff,
  HardDriveUpload,
  KeyRound,
  Lock,
  Menu,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { PrivateSafeUnlockRequiredError, useNotes } from '../context/NotesContext';
import { ExportModal } from '../components/ExportModal';
import { PrivateSafeAuthDialog } from '../components/PrivateSafeAuthDialog';
import {
  base64ToBytes,
  ChunkedExportHeader,
  decryptEncryptedExport,
  decryptExportBlobChunked,
  EncryptedExportEnvelope,
  inspectChunkedExportHeader,
  isEncryptedExportEnvelope,
  verifyPasscodeHash,
} from '../services/cryptoService';
import { deliverExportBlob, executeExport } from '../services/exportService';
import { Note } from '../types/models';

type PendingDecryptTarget =
  | { kind: 'envelope'; envelope: EncryptedExportEnvelope }
  | { kind: 'chunked'; file: File; header: ChunkedExportHeader };

interface ImportExportScreenProps {
  onOpenDrawer: () => void;
}

export function ImportExportScreen({ onOpenDrawer }: ImportExportScreenProps) {
  const {
    rawNotes,
    archivedNotes,
    privateNotes,
    trashNotes,
    isPrivateSafeUnlocked,
    allNotebooks,
    allTags,
    settings,
    vaultEncrypted,
    isLanClient,
    restoreFullBackupJson,
    unlockPrivateSafe,
    setPrivateSafePasscode,
    registerBackHandler,
    emitToast,
  } = useNotes();

  const [isCreatingBackup, setIsCreatingBackup] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [includePrivateInBackup, setIncludePrivateInBackup] = useState(true);
  const [includeTrashInBackup, setIncludeTrashInBackup] = useState(true);
  const [encryptBackup, setEncryptBackup] = useState(() => vaultEncrypted);
  const [showBackupAuthDialog, setShowBackupAuthDialog] = useState(false);
  const [showCenterAuthDialog, setShowCenterAuthDialog] = useState(false);

  const [showEncryptBackupModal, setShowEncryptBackupModal] = useState(false);
  const [pendingBackupPrivateUnlocked, setPendingBackupPrivateUnlocked] = useState(false);
  const [backupPassword, setBackupPassword] = useState('');
  const [backupConfirmPassword, setBackupConfirmPassword] = useState('');
  const [showBackupPass, setShowBackupPass] = useState(false);
  const [backupPassError, setBackupPassError] = useState<string | null>(null);

  const [pendingDecryptTarget, setPendingDecryptTarget] =
    useState<PendingDecryptTarget | null>(null);
  const [decryptPassword, setDecryptPassword] = useState('');
  const [showDecryptPass, setShowDecryptPass] = useState(false);
  const [decryptBusy, setDecryptBusy] = useState(false);
  const [decryptError, setDecryptError] = useState<string | null>(null);
  const [pendingPrivateRestore, setPendingPrivateRestore] = useState<{
    jsonText: string;
    requiredPasscodeHash?: string;
  } | null>(null);

  const exportableNotes = React.useMemo(
    () => [
      ...rawNotes,
      ...archivedNotes,
      ...(isPrivateSafeUnlocked ? privateNotes : []),
    ],
    [rawNotes, archivedNotes, privateNotes, isPrivateSafeUnlocked]
  );

  const backupInputRef = useRef<HTMLInputElement>(null);
  const accent = settings.accentColorHex || '#7C4DFF';

  useEffect(() => {
    return registerBackHandler(() => {
      if (pendingPrivateRestore) {
        setPendingPrivateRestore(null);
        return true;
      }
      if (pendingDecryptTarget) {
        setPendingDecryptTarget(null);
        return true;
      }
      if (showEncryptBackupModal) {
        setShowEncryptBackupModal(false);
        return true;
      }
      if (showBackupAuthDialog) {
        setShowBackupAuthDialog(false);
        return true;
      }
      if (showCenterAuthDialog) {
        setShowCenterAuthDialog(false);
        return true;
      }
      if (showExportModal) {
        setShowExportModal(false);
        return true;
      }
      return false;
    });
  }, [
    registerBackHandler,
    pendingPrivateRestore,
    pendingDecryptTarget,
    showEncryptBackupModal,
    showBackupAuthDialog,
    showCenterAuthDialog,
    showExportModal,
  ]);

  const tryRestoreJsonWithPrivatePrompt = (jsonText: string) => {
    try {
      restoreFullBackupJson(jsonText);
    } catch (err) {
      if (err instanceof PrivateSafeUnlockRequiredError) {
        setPendingPrivateRestore({
          jsonText,
          requiredPasscodeHash: err.requiredPasscodeHash,
        });
        emitToast('Unlock PrivateSafe to restore private notes safely');
        return;
      }
      throw err;
    }
  };

  const handleRestoreBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const chunked = await inspectChunkedExportHeader(file);
      if (chunked) {
        setDecryptPassword('');
        setShowDecryptPass(false);
        setDecryptError(null);
        setPendingDecryptTarget({
          kind: 'chunked',
          file,
          header: chunked.header,
        });
        return;
      }

      const text = await file.text();
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(text.trim());
      } catch {
        parsed = null;
      }
      if (isEncryptedExportEnvelope(parsed)) {
        setDecryptPassword('');
        setShowDecryptPass(false);
        setDecryptError(null);
        setPendingDecryptTarget({ kind: 'envelope', envelope: parsed });
        return;
      }
      tryRestoreJsonWithPrivatePrompt(text);
    } catch (err) {
      const msg = err instanceof Error ? err.message.trim() : '';
      emitToast(msg || 'Invalid backup or encrypted file');
    } finally {
      e.target.value = '';
    }
  };

  const handleDecryptSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingDecryptTarget) return;
    if (!decryptPassword) {
      setDecryptError('Please enter the export password.');
      return;
    }
    setDecryptBusy(true);
    setDecryptError(null);
    try {
      if (pendingDecryptTarget.kind === 'chunked') {
        const { blob, header } = await decryptExportBlobChunked(
          pendingDecryptTarget.file,
          decryptPassword
        );
        if (header.originalFormat === 'JSON') {
          const plaintext = await blob.text();
          tryRestoreJsonWithPrivatePrompt(plaintext);
        } else {
          const res = await deliverExportBlob(
            blob,
            header.originalFilename || 'InkPad_Unlocked',
            header.originalMimeType || 'application/octet-stream'
          );
          emitToast(
            res.location
              ? `Decrypted and saved ${res.filename} to ${res.location}`
              : `Decrypted ${res.filename}`
          );
        }
      } else {
        const env = pendingDecryptTarget.envelope;
        const plaintext = await decryptEncryptedExport(env, decryptPassword);
        if (env.originalFormat === 'JSON') {
          tryRestoreJsonWithPrivatePrompt(plaintext);
        } else {
          const blobPart: BlobPart =
            env.encoding === 'base64'
              ? (() => {
                  const bytes = base64ToBytes(plaintext);
                  return bytes.buffer.slice(
                    bytes.byteOffset,
                    bytes.byteOffset + bytes.byteLength
                  ) as ArrayBuffer;
                })()
              : plaintext;
          const blob = new Blob([blobPart], {
            type: env.originalMimeType || 'application/octet-stream',
          });
          const res = await deliverExportBlob(
            blob,
            env.originalFilename || 'InkPad_Unlocked',
            env.originalMimeType || 'application/octet-stream'
          );
          emitToast(
            res.location
              ? `Decrypted and saved ${res.filename} to ${res.location}`
              : `Decrypted ${res.filename}`
          );
        }
      }
      setPendingDecryptTarget(null);
      setDecryptPassword('');
    } catch (err) {
      setDecryptError(
        err instanceof Error ? err.message : 'Incorrect export password.'
      );
    } finally {
      setDecryptBusy(false);
    }
  };

  const runFullJsonBackup = async (
    privateUnlockedNow: boolean,
    encryptionPassword?: string
  ) => {
    const canIncludePrivate = includePrivateInBackup && privateUnlockedNow;
    const includedTrash = includeTrashInBackup
      ? trashNotes.filter((n) => !n.isPrivate || canIncludePrivate)
      : [];
    const backupNotes: Note[] = [
      ...rawNotes,
      ...archivedNotes,
      ...(canIncludePrivate ? privateNotes : []),
      ...includedTrash,
    ];

    if (backupNotes.length === 0 && allNotebooks.length === 0) {
      emitToast('No notes or folders to back up yet.');
      return;
    }

    setIsCreatingBackup(true);
    try {
      const datePart = new Date().toISOString().slice(0, 10);
      const res = await executeExport({
        notes: backupNotes,
        notebooks: allNotebooks,
        tags: allTags,
        privateSafePasscode: canIncludePrivate
          ? settings.privateSafePasscode || undefined
          : undefined,
        forceBundle: true,
        format: 'JSON',
        filename: `InkPad_Full_Backup_${datePart}`,
        includeHeader: true,
        includeMetadata: true,
        encryptionPassword,
      });
      if (res.location) {
        emitToast(`Backup saved to ${res.location}`);
      } else {
        emitToast(`Backup downloaded (${res.filename})`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      emitToast(msg ? `Backup failed: ${msg}` : 'Failed to create backup');
    } finally {
      setIsCreatingBackup(false);
    }
  };

  const startBackupWithEncryptionChoice = async (privateUnlockedNow: boolean) => {
    if (encryptBackup) {
      setPendingBackupPrivateUnlocked(privateUnlockedNow);
      setBackupPassword('');
      setBackupConfirmPassword('');
      setShowBackupPass(false);
      setBackupPassError(null);
      setShowEncryptBackupModal(true);
      return;
    }
    await runFullJsonBackup(privateUnlockedNow);
  };

  const handleEncryptBackupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (backupPassword.trim().length < 6) {
      setBackupPassError('Backup password must be at least 6 characters.');
      return;
    }
    if (backupPassword !== backupConfirmPassword) {
      setBackupPassError('Passwords do not match.');
      return;
    }
    const pass = backupPassword;
    setShowEncryptBackupModal(false);
    setBackupPassword('');
    setBackupConfirmPassword('');
    await runFullJsonBackup(pendingBackupPrivateUnlocked, pass);
  };

  const handleFullJsonBackup = async () => {
    const hasLockedPrivateNotes =
      privateNotes.length > 0 || trashNotes.some((n) => n.isPrivate);
    if (
      includePrivateInBackup &&
      hasLockedPrivateNotes &&
      !isPrivateSafeUnlocked
    ) {
      if (settings.privateSafePasscode) {
        setShowBackupAuthDialog(true);
        return;
      }
      if (isLanClient) {
        emitToast('PrivateSafe passcode must be set on the host device to export private notes');
        await startBackupWithEncryptionChoice(false);
        return;
      }
    }
    await startBackupWithEncryptionChoice(
      isPrivateSafeUnlocked || (!isLanClient && !settings.privateSafePasscode)
    );
  };

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-3 border-b border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] px-4 sm:px-6 py-4">
        <button
          type="button"
          onClick={onOpenDrawer}
          className="lg:hidden rounded-xl p-2 hover:bg-black/5 dark:hover:bg-white/10"
          aria-label="Open menu"
        >
          <Menu className="h-5 w-5" />
        </button>
        <div className="flex items-center gap-2">
          <Download className="h-5 w-5 text-[#7C4DFF]" />
          <h1 className="font-display text-xl font-bold">Import & Export</h1>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="mx-auto max-w-4xl space-y-5">
          {/* Export Notes & Archives Card */}
          <section className="rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EDE7F6] dark:bg-[#282046] text-[#7C4DFF]">
                  <Upload className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="font-display text-base font-bold">
                    Export Notes & Archives
                  </h2>
                  <p className="mt-1 text-sm text-[#4A4458] dark:text-[#C8C0DD]">
                    Export single or multiple notes as PDF, Markdown, HTML, TXT, JSON, or bundled ZIP archives ({exportableNotes.length} note{exportableNotes.length === 1 ? '' : 's'}).
                  </p>
                  {privateNotes.length > 0 && !isPrivateSafeUnlocked && (
                    isLanClient && !settings.privateSafePasscode ? (
                      <p className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-[#4A4458] dark:text-[#C8C0DD]">
                        <Lock className="h-3 w-3 text-[#7C4DFF]" />
                        <span>
                          Set a PrivateSafe PIN on the host device to export {privateNotes.length} private note
                          {privateNotes.length === 1 ? '' : 's'}
                        </span>
                      </p>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setShowCenterAuthDialog(true)}
                        className="mt-1.5 inline-flex items-center gap-1 text-xs font-semibold text-[#7C4DFF] hover:underline"
                      >
                        <Lock className="h-3 w-3" />
                        <span>
                          Unlock PrivateSafe to include {privateNotes.length} private note
                          {privateNotes.length === 1 ? '' : 's'}
                        </span>
                      </button>
                    )
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowExportModal(true)}
                className="flex items-center justify-center gap-2 rounded-xl border border-[#7C4DFF] bg-[#EDE7F6] dark:bg-[#282046] px-4 py-2.5 text-sm font-semibold text-[#311B92] dark:text-[#EDE7F6] hover:opacity-90 shrink-0"
              >
                <Download className="h-4 w-4" />
                <span>Open Export Center</span>
              </button>
            </div>
          </section>

          {/* Full JSON Backup & Restore */}
          <section className="rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-6">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EDE7F6] dark:bg-[#282046] text-[#7C4DFF]">
                  <HardDriveUpload className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="font-display text-base font-bold">
                    Full JSON Backup & Restore
                  </h2>
                  <p className="mt-1 text-sm text-[#4A4458] dark:text-[#C8C0DD]">
                    Create a full `.json` backup or restore an exported backup while preserving folders, categories, tags, private notes, and trash items.
                  </p>

                  <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs text-[#4A4458] dark:text-[#C8C0DD]">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includePrivateInBackup}
                        onChange={(e) => setIncludePrivateInBackup(e.target.checked)}
                        className="h-3.5 w-3.5 rounded accent-[#7C4DFF]"
                      />
                      <span>
                        Include PrivateSafe ({privateNotes.length})
                      </span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeTrashInBackup}
                        onChange={(e) => setIncludeTrashInBackup(e.target.checked)}
                        className="h-3.5 w-3.5 rounded accent-[#7C4DFF]"
                      />
                      <span>Include Trash ({trashNotes.length})</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer font-semibold text-[#1C1833] dark:text-[#F0EBF9]">
                      <input
                        type="checkbox"
                        checked={encryptBackup}
                        onChange={(e) => setEncryptBackup(e.target.checked)}
                        className="h-3.5 w-3.5 rounded accent-[#7C4DFF]"
                      />
                      <span>Encrypt backup (AES-256-GCM)</span>
                    </label>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={isCreatingBackup}
                  onClick={handleFullJsonBackup}
                  style={{ backgroundColor: accent }}
                  className="flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-50"
                >
                  <Download className="h-4 w-4" />
                  <span>{isCreatingBackup ? 'Backing up...' : 'Download Full Backup'}</span>
                </button>
                <input
                  ref={backupInputRef}
                  type="file"
                  accept=".json,.enc.json,.inkpad.enc,.enc"
                  onChange={handleRestoreBackup}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => backupInputRef.current?.click()}
                  className="flex items-center justify-center gap-2 rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] px-4 py-2.5 text-sm font-semibold text-[#1C1833] dark:text-[#F0EBF9] hover:bg-[#F3EEF9] dark:hover:bg-[#1E1835]"
                >
                  <HardDriveUpload className="h-4 w-4 text-[#7C4DFF]" />
                  <span>Restore / Decrypt File</span>
                </button>
              </div>
            </div>
          </section>

          {/* Offline Processing Notice */}
          <div className="flex items-start gap-3 rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#EDE7F6]/60 dark:bg-[#231D3A]/60 p-4 text-sm text-[#4A4458] dark:text-[#C8C0DD]">
            <ShieldCheck className="h-5 w-5 text-[#7C4DFF] shrink-0 mt-0.5" />
            <span>
              All imports, exports, and AES-256-GCM encryption/decryption run 100% locally on your device. Encrypted `.json`, `.enc.json`, and `.inkpad.enc` files can be unlocked anytime with your export password.
            </span>
          </div>
        </div>
      </main>

      {showExportModal && (
        <ExportModal
          note={null}
          allNotes={exportableNotes}
          onDismiss={() => setShowExportModal(false)}
        />
      )}

      {showBackupAuthDialog && (
        <PrivateSafeAuthDialog
          isSetPasscodeMode={!settings.privateSafePasscode}
          onConfirm={(pin) => {
            if (!settings.privateSafePasscode) {
              if (isLanClient) {
                emitToast('PrivateSafe passcode must be set on the host device');
                return false;
              }
              setPrivateSafePasscode(pin);
              setShowBackupAuthDialog(false);
              void startBackupWithEncryptionChoice(true);
              return true;
            }
            const ok = unlockPrivateSafe(pin);
            if (ok) {
              setShowBackupAuthDialog(false);
              void startBackupWithEncryptionChoice(true);
            }
            return ok;
          }}
          onDismiss={() => setShowBackupAuthDialog(false)}
        />
      )}

      {showCenterAuthDialog && (
        <PrivateSafeAuthDialog
          isSetPasscodeMode={!settings.privateSafePasscode}
          onConfirm={(pin) => {
            if (!settings.privateSafePasscode) {
              if (isLanClient) {
                emitToast('PrivateSafe passcode must be set on the host device');
                return false;
              }
              setPrivateSafePasscode(pin);
              setShowCenterAuthDialog(false);
              return true;
            }
            const ok = unlockPrivateSafe(pin);
            if (ok) {
              setShowCenterAuthDialog(false);
            }
            return ok;
          }}
          onDismiss={() => setShowCenterAuthDialog(false)}
        />
      )}

      {showEncryptBackupModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4"
          onClick={() => setShowEncryptBackupModal(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <KeyRound className="h-5 w-5 text-[#7C4DFF]" />
                <h3 className="font-display text-base font-bold">
                  Encrypt Full Backup (AES-256-GCM)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowEncryptBackupModal(false)}
                className="rounded-lg p-1.5 text-[#4A4458] dark:text-[#C8C0DD] hover:bg-black/5 dark:hover:bg-white/10"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-[#4A4458] dark:text-[#C8C0DD] mb-4">
              Choose a password to encrypt this backup file. Keep this password safe — it is required to restore the backup later.
            </p>
            <form onSubmit={handleEncryptBackupSubmit} className="space-y-3">
              <div className="relative">
                <input
                  type={showBackupPass ? 'text' : 'password'}
                  value={backupPassword}
                  onChange={(e) => {
                    setBackupPassword(e.target.value);
                    if (backupPassError) setBackupPassError(null);
                  }}
                  autoFocus
                  placeholder="Backup password (min. 6 chars)..."
                  className="w-full rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] pl-3.5 pr-10 py-2.5 text-sm focus:border-[#7C4DFF] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowBackupPass((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-[#4A4458] dark:text-[#C8C0DD]"
                  aria-label={showBackupPass ? 'Hide password' : 'Show password'}
                >
                  {showBackupPass ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
              <input
                type={showBackupPass ? 'text' : 'password'}
                value={backupConfirmPassword}
                onChange={(e) => {
                  setBackupConfirmPassword(e.target.value);
                  if (backupPassError) setBackupPassError(null);
                }}
                placeholder="Confirm backup password..."
                className="w-full rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3.5 py-2.5 text-sm focus:border-[#7C4DFF] focus:outline-none"
              />
              {backupPassError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs font-medium text-red-700 dark:text-red-300"
                >
                  {backupPassError}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowEncryptBackupModal(false)}
                  className="rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] px-4 py-2 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  style={{ backgroundColor: accent }}
                  className="rounded-xl px-4 py-2 text-xs font-semibold text-white hover:opacity-95"
                >
                  Encrypt & Download
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {pendingDecryptTarget && (() => {
        const targetMeta =
          pendingDecryptTarget.kind === 'chunked'
            ? pendingDecryptTarget.header
            : pendingDecryptTarget.envelope;
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4"
            onClick={() => !decryptBusy && setPendingDecryptTarget(null)}
          >
            <div
              className="w-full max-w-md rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-6 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <Lock className="h-5 w-5 text-[#7C4DFF]" />
                  <h3 className="font-display text-base font-bold">
                    Unlock Encrypted File
                  </h3>
                </div>
                <button
                  type="button"
                  disabled={decryptBusy}
                  onClick={() => setPendingDecryptTarget(null)}
                  className="rounded-lg p-1.5 text-[#4A4458] dark:text-[#C8C0DD] hover:bg-black/5 dark:hover:bg-white/10"
                  aria-label="Close"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="text-xs text-[#4A4458] dark:text-[#C8C0DD] mb-4">
                {targetMeta.originalFormat === 'JSON'
                  ? 'Enter the password used when exporting this encrypted backup to restore your notes.'
                  : `Enter the export password to unlock and save "${targetMeta.originalFilename}".`}
              </p>
              <form onSubmit={handleDecryptSubmit} className="space-y-3">
                <div className="relative">
                  <input
                    type={showDecryptPass ? 'text' : 'password'}
                    value={decryptPassword}
                    onChange={(e) => {
                      setDecryptPassword(e.target.value);
                      if (decryptError) setDecryptError(null);
                    }}
                    autoFocus
                    placeholder="Enter export password..."
                    className="w-full rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] pl-3.5 pr-10 py-2.5 text-sm focus:border-[#7C4DFF] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowDecryptPass((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-[#4A4458] dark:text-[#C8C0DD]"
                    aria-label={showDecryptPass ? 'Hide password' : 'Show password'}
                  >
                    {showDecryptPass ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
                {decryptError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs font-medium text-red-700 dark:text-red-300"
                  >
                    {decryptError}
                  </div>
                )}
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    disabled={decryptBusy}
                    onClick={() => setPendingDecryptTarget(null)}
                    className="rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] px-4 py-2 text-xs font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={decryptBusy}
                    style={{ backgroundColor: accent }}
                    className="rounded-xl px-4 py-2 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-60"
                  >
                    {decryptBusy
                      ? 'Decrypting...'
                      : targetMeta.originalFormat === 'JSON'
                      ? 'Unlock & Restore'
                      : 'Unlock & Save'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {pendingPrivateRestore && (
        <PrivateSafeAuthDialog
          isSetPasscodeMode={false}
          onConfirm={(pin) => {
            if (settings.privateSafePasscode) {
              const ok = unlockPrivateSafe(pin);
              if (!ok) return false;
            } else if (pendingPrivateRestore.requiredPasscodeHash) {
              const matches = verifyPasscodeHash(
                pin,
                pendingPrivateRestore.requiredPasscodeHash
              );
              if (!matches) {
                emitToast('Incorrect PrivateSafe passcode for backup');
                return false;
              }
              if (isLanClient) {
                emitToast('PrivateSafe passcode must be set on the host device');
                return false;
              }
              setPrivateSafePasscode(pin);
            }
            const jsonText = pendingPrivateRestore.jsonText;
            setPendingPrivateRestore(null);
            try {
              restoreFullBackupJson(jsonText);
            } catch (err) {
              const msg = err instanceof Error ? err.message : '';
              emitToast(msg || 'Failed to restore backup');
            }
            return true;
          }}
          onDismiss={() => setPendingPrivateRestore(null)}
        />
      )}
    </div>
  );
}
