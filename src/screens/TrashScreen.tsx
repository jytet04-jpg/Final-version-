import React, { useEffect, useState } from 'react';
import { AlertTriangle, Lock, Menu, RotateCcw, Trash2 } from 'lucide-react';
import { useNotes } from '../context/NotesContext';
import { NOTE_TYPE_LABELS } from '../constants/theme';
import { PrivateSafeAuthDialog } from '../components/PrivateSafeAuthDialog';
import { getNotePreviewText } from '../utils/noteText';

interface TrashScreenProps {
  onOpenDrawer: () => void;
}

export function TrashScreen({ onOpenDrawer }: TrashScreenProps) {
  const {
    trashNotes,
    settings,
    isPrivateSafeUnlocked,
    isLanClient,
    emitToast,
    unlockPrivateSafe,
    setPrivateSafePasscode,
    restoreNoteFromTrash,
    deleteNotePermanently,
    emptyTrash,
    registerBackHandler,
  } = useNotes();

  const [confirmEmptyOpen, setConfirmEmptyOpen] = useState(false);
  const [notePendingPermanentDelete, setNotePendingPermanentDelete] = useState<number | null>(
    null
  );
  const [pendingUnlockAction, setPendingUnlockAction] = useState<
    | { type: 'restore'; noteId: number }
    | { type: 'delete'; noteId: number }
    | { type: 'empty' }
    | null
  >(null);
  const [showAuthDialog, setShowAuthDialog] = useState(false);

  const retentionDays = settings.trashRetentionDays || 30;
  const hasPasscode = Boolean(settings.privateSafePasscode);
  const hasLockedPrivateInTrash =
    !isPrivateSafeUnlocked && trashNotes.some((n) => n.isPrivate);

  useEffect(() => {
    return registerBackHandler(() => {
      if (showAuthDialog) {
        setShowAuthDialog(false);
        setPendingUnlockAction(null);
        return true;
      }
      if (notePendingPermanentDelete !== null) {
        setNotePendingPermanentDelete(null);
        return true;
      }
      if (confirmEmptyOpen) {
        setConfirmEmptyOpen(false);
        return true;
      }
      return false;
    });
  }, [registerBackHandler, showAuthDialog, notePendingPermanentDelete, confirmEmptyOpen]);

  const formatDate = (ts: number) => {
    if (!ts) return 'Unknown';
    return new Date(ts).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  };

  return (
    <div className="flex h-full flex-col">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] px-4 sm:px-6 py-3.5 sm:py-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onOpenDrawer}
            className="lg:hidden rounded-xl p-2 hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
            aria-label="Open menu"
          >
            <Menu className="h-5 w-5" />
          </button>
          <div className="flex items-center gap-2 min-w-0">
            <Trash2 className="h-5 w-5 text-[#7C4DFF] shrink-0" />
            <h1 className="font-display text-lg sm:text-xl font-bold truncate">Trash Bin</h1>
            {trashNotes.length > 0 && (
              <span className="ml-1 text-xs font-medium text-[#4A4458] dark:text-[#C8C0DD] tabular-nums shrink-0">
                · {trashNotes.length} {trashNotes.length === 1 ? 'note' : 'notes'}
              </span>
            )}
          </div>
        </div>

        {trashNotes.length > 0 && (
          <button
            type="button"
            onClick={() => {
              if (hasLockedPrivateInTrash) {
                if (!hasPasscode && isLanClient) {
                  emitToast('PrivateSafe passcode must be set on the host device');
                  return;
                }
                setPendingUnlockAction({ type: 'empty' });
                setShowAuthDialog(true);
                return;
              }
              setConfirmEmptyOpen(true);
            }}
            className="flex items-center gap-1.5 rounded-xl border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3.5 py-2 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/70 transition-colors shrink-0"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Empty Trash</span>
          </button>
        )}
      </header>

      <main className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="mx-auto max-w-4xl space-y-4">
          <div className="flex items-start gap-3 rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] px-4 py-3 text-sm text-[#4A4458] dark:text-[#C8C0DD]">
            <AlertTriangle className="h-4 w-4 text-[#FF9800] shrink-0 mt-0.5" />
            <span>
              Notes in Trash are automatically and permanently deleted after {retentionDays} days.
            </span>
          </div>

          {trashNotes.length === 0 ? (
            <div className="flex min-h-[300px] flex-col items-center justify-center text-center px-6">
              <Trash2 className="h-12 w-12 text-[#7C4DFF]/35 mb-3" />
              <h2 className="font-display text-base font-bold">Trash Bin is Empty</h2>
              <p className="mt-1 text-sm text-[#4A4458] dark:text-[#C8C0DD]">
                Deleted notes appear here before permanent removal.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {trashNotes.map((note) => {
                const isPrivateLocked = note.isPrivate && !isPrivateSafeUnlocked;
                return (
                <div
                  key={note.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-4"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-xs text-[#4A4458] dark:text-[#C8C0DD] mb-1">
                      <span className="font-medium">{NOTE_TYPE_LABELS[note.type]}</span>
                      <span>·</span>
                      <span className="tabular-nums">
                        Trashed {formatDate(note.trashedTimestamp)}
                      </span>
                      {!isPrivateLocked && note.notebookName && (
                        <>
                          <span>·</span>
                          <span className="truncate">{note.notebookName}</span>
                        </>
                      )}
                      {note.isPrivate && (
                        <>
                          <span>·</span>
                          <span className="inline-flex items-center gap-1 font-semibold text-[#7C4DFF]">
                            <Lock className="h-3 w-3" />
                            Private
                          </span>
                        </>
                      )}
                    </div>
                    <h3 className="font-display text-base font-bold truncate text-[#1C1833] dark:text-[#F0EBF9]">
                      {isPrivateLocked
                        ? 'Private Note (Locked)'
                        : note.title || 'Untitled Note'}
                    </h3>
                    {isPrivateLocked ? (
                      <p className="mt-1 text-sm italic text-[#4A4458] dark:text-[#C8C0DD]">
                        Protected by PrivateSafe PIN. Unlock to preview, restore, or delete.
                      </p>
                    ) : (
                      <p className="mt-1 text-sm text-[#4A4458] dark:text-[#C8C0DD] line-clamp-2">
                        {getNotePreviewText(note)}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        if (isPrivateLocked) {
                          if (!hasPasscode && isLanClient) {
                            emitToast('PrivateSafe passcode must be set on the host device');
                            return;
                          }
                          setPendingUnlockAction({ type: 'restore', noteId: note.id });
                          setShowAuthDialog(true);
                          return;
                        }
                        restoreNoteFromTrash(note.id);
                      }}
                      className="flex items-center gap-1.5 rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] px-3 py-2 text-xs font-semibold text-[#1C1833] dark:text-[#F0EBF9] hover:bg-[#F3EEF9] dark:hover:bg-[#1E1835] transition-colors"
                    >
                      <RotateCcw className="h-3.5 w-3.5 text-[#7C4DFF]" />
                      <span>{isPrivateLocked ? 'Unlock & Restore' : 'Restore'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (isPrivateLocked) {
                          if (!hasPasscode && isLanClient) {
                            emitToast('PrivateSafe passcode must be set on the host device');
                            return;
                          }
                          setPendingUnlockAction({ type: 'delete', noteId: note.id });
                          setShowAuthDialog(true);
                          return;
                        }
                        setNotePendingPermanentDelete(note.id);
                      }}
                      className="flex items-center gap-1.5 rounded-xl border border-red-200 dark:border-red-900/50 px-3 py-2 text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Delete Forever</span>
                    </button>
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </div>
      </main>

      {confirmEmptyOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setConfirmEmptyOpen(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-display text-lg font-bold">Empty Trash?</h3>
            <p className="mt-2 text-sm text-[#4A4458] dark:text-[#C8C0DD]">
              This will permanently delete all {trashNotes.length} trashed note
              {trashNotes.length === 1 ? '' : 's'} and their version history. This action cannot be undone.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmEmptyOpen(false)}
                className="rounded-xl px-4 py-2 text-sm font-medium text-[#4A4458] dark:text-[#C8C0DD] hover:bg-black/5 dark:hover:bg-white/10"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  emptyTrash();
                  setConfirmEmptyOpen(false);
                }}
                className="rounded-xl bg-red-600 hover:bg-red-700 px-4 py-2 text-sm font-semibold text-white"
              >
                Empty Trash
              </button>
            </div>
          </div>
        </div>
      )}

      {notePendingPermanentDelete !== null && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setNotePendingPermanentDelete(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-display text-lg font-bold">Delete Forever?</h3>
            <p className="mt-2 text-sm text-[#4A4458] dark:text-[#C8C0DD]">
              This note and its version history will be permanently removed.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNotePendingPermanentDelete(null)}
                className="rounded-xl px-4 py-2 text-sm font-medium text-[#4A4458] dark:text-[#C8C0DD] hover:bg-black/5 dark:hover:bg-white/10"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  deleteNotePermanently(notePendingPermanentDelete);
                  setNotePendingPermanentDelete(null);
                }}
                className="rounded-xl bg-red-600 hover:bg-red-700 px-4 py-2 text-sm font-semibold text-white"
              >
                Delete Forever
              </button>
            </div>
          </div>
        </div>
      )}

      {showAuthDialog && (
        <PrivateSafeAuthDialog
          isSetPasscodeMode={!hasPasscode}
          onConfirm={(pin) => {
            const action = pendingUnlockAction;
            const proceed = () => {
              setShowAuthDialog(false);
              setPendingUnlockAction(null);
              if (!action) return;
              if (action.type === 'restore') {
                restoreNoteFromTrash(action.noteId);
              } else if (action.type === 'delete') {
                setNotePendingPermanentDelete(action.noteId);
              } else if (action.type === 'empty') {
                setConfirmEmptyOpen(true);
              }
            };
            if (!hasPasscode) {
              if (isLanClient) {
                emitToast('PrivateSafe passcode must be set on the host device');
                return false;
              }
              setPrivateSafePasscode(pin);
              proceed();
              return true;
            }
            const ok = unlockPrivateSafe(pin);
            if (ok) {
              proceed();
            }
            return ok;
          }}
          onDismiss={() => {
            setShowAuthDialog(false);
            setPendingUnlockAction(null);
          }}
        />
      )}
    </div>
  );
}
