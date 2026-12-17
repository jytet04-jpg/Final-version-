import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  BookmarkPlus,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  History,
  Lock,
  RotateCcw,
} from 'lucide-react';
import { useNotes } from '../context/NotesContext';
import { ChecklistItem, Note, NoteHistory } from '../types/models';
import { PrivateSafeAuthDialog } from '../components/PrivateSafeAuthDialog';

interface NoteHistoryScreenProps {
  noteId: number;
  onBack: () => void;
  onVersionRestored: (restored: Note) => void;
}

export function NoteHistoryScreen({
  noteId,
  onBack,
  onVersionRestored,
}: NoteHistoryScreenProps) {
  const {
    getNoteById,
    getHistoryForNote,
    saveManualHistorySnapshot,
    revertNoteToHistory,
    isPrivateSafeUnlocked,
    isLanClient,
    settings,
    unlockPrivateSafe,
    setPrivateSafePasscode,
    emitToast,
    registerBackHandler,
  } = useNotes();

  const note = getNoteById(noteId);
  const isLockedPrivateNote = Boolean(note?.isPrivate && !isPrivateSafeUnlocked);
  const historyList = isLockedPrivateNote ? [] : getHistoryForNote(noteId);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [pendingRestore, setPendingRestore] = useState<NoteHistory | null>(null);
  const [showAuthDialog, setShowAuthDialog] = useState<boolean>(() => isLockedPrivateNote);

  useEffect(() => {
    if (isLockedPrivateNote) {
      setExpandedId(null);
      setPendingRestore(null);
      setShowAuthDialog(true);
    } else {
      setShowAuthDialog(false);
    }
  }, [isLockedPrivateNote]);

  useEffect(() => {
    return registerBackHandler(() => {
      if (showAuthDialog) {
        setShowAuthDialog(false);
        return true;
      }
      if (pendingRestore) {
        setPendingRestore(null);
        return true;
      }
      return false;
    });
  }, [registerBackHandler, showAuthDialog, pendingRestore]);

  const formatDate = (ts: number) =>
    new Date(ts).toLocaleString(undefined, {
      month: 'short',
      day: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

  const getChecklistCount = (json: string) => {
    try {
      const arr = JSON.parse(json) as ChecklistItem[];
      return Array.isArray(arr) ? arr.length : 0;
    } catch {
      return 0;
    }
  };

  if (isLockedPrivateNote) {
    const isUnsetOnLanClient = !settings.privateSafePasscode && isLanClient;
    return (
      <div className="flex h-full flex-col bg-[#F8F6FC] dark:bg-[#0F0C1B] text-[#1C1833] dark:text-[#F0EBF9]">
        <header className="flex items-center gap-3 border-b border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] px-4 sm:px-6 py-3.5">
          <button
            type="button"
            onClick={onBack}
            className="rounded-xl p-2 hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
            aria-label="Back"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="min-w-0">
            <h1 className="font-display text-base sm:text-lg font-bold truncate">
              Note History Timeline
            </h1>
            <p className="text-xs text-[#4A4458] dark:text-[#C8C0DD] truncate">
              PrivateSafe Note (Locked)
            </p>
          </div>
        </header>

        <main className="flex flex-1 flex-col items-center justify-center p-6 text-center">
          <Lock className="h-12 w-12 text-[#7C4DFF]/50 mb-3" />
          <h2 className="font-display text-base font-bold">
            {isUnsetOnLanClient ? 'PrivateSafe Passcode Not Set' : 'PrivateSafe Locked'}
          </h2>
          <p className="mt-1 max-w-sm text-sm text-[#4A4458] dark:text-[#C8C0DD]">
            {isUnsetOnLanClient
              ? 'Set a PrivateSafe PIN on the host device to unlock and view private note history.'
              : 'Authenticate to view or restore version history for this private note.'}
          </p>
          {!isUnsetOnLanClient && (
            <button
              type="button"
              onClick={() => setShowAuthDialog(true)}
              className="mt-4 rounded-xl bg-[#673AB7] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#5E35B1]"
            >
              Unlock PrivateSafe
            </button>
          )}
        </main>

        {showAuthDialog && !isUnsetOnLanClient && (
          <PrivateSafeAuthDialog
            isSetPasscodeMode={!settings.privateSafePasscode}
            onConfirm={(pin) => {
              if (!settings.privateSafePasscode) {
                if (isLanClient) {
                  emitToast('PrivateSafe passcode must be set on the host device');
                  return false;
                }
                setPrivateSafePasscode(pin);
                setShowAuthDialog(false);
                return true;
              }
              const ok = unlockPrivateSafe(pin);
              if (ok) {
                setShowAuthDialog(false);
              }
              return ok;
            }}
            onDismiss={() => {
              setShowAuthDialog(false);
              onBack();
            }}
          />
        )}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-[#F8F6FC] dark:bg-[#0F0C1B] text-[#1C1833] dark:text-[#F0EBF9]">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] px-4 sm:px-6 py-3.5">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <button
            type="button"
            onClick={onBack}
            className="rounded-xl p-2 hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
            aria-label="Back"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="min-w-0">
            <h1 className="font-display text-base sm:text-lg font-bold truncate">Note History Timeline</h1>
            {note && (
              <p className="text-xs text-[#4A4458] dark:text-[#C8C0DD] truncate">
                {note.title || 'Untitled Note'}
              </p>
            )}
          </div>
        </div>

        {note && (
          <button
            type="button"
            onClick={() => saveManualHistorySnapshot(note, 'Manual Snapshot')}
            className="flex items-center gap-2 rounded-xl bg-[#673AB7] hover:bg-[#5E35B1] px-3.5 sm:px-4 py-2 text-xs font-semibold text-white shrink-0"
          >
            <BookmarkPlus className="h-4 w-4" />
            <span>Save Snapshot</span>
          </button>
        )}
      </header>

      <main className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="mx-auto max-w-3xl space-y-4">
          <div className="flex items-center gap-3.5 rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-4">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#EDE7F6] dark:bg-[#282046] text-[#673AB7] dark:text-[#D1C4E9]">
              <History className="h-5 w-5" />
            </div>
            <div>
              <div className="font-display text-base font-bold tabular-nums">
                {historyList.length} Saved Local Versions
              </div>
              <p className="text-xs text-[#4A4458] dark:text-[#C8C0DD]">
                Every edit is safely versioned locally. Preview details and restore any prior state.
              </p>
            </div>
          </div>

          {historyList.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-12 text-center">
              <History className="h-12 w-12 text-[#7C4DFF]/40 mb-3" />
              <h2 className="font-display text-base font-bold">No History Records Yet</h2>
              <p className="mt-1 text-sm text-[#4A4458] dark:text-[#C8C0DD] max-w-sm">
                Saving or editing this note automatically creates version snapshots.
              </p>
              {note && (
                <button
                  type="button"
                  onClick={() => saveManualHistorySnapshot(note, 'Initial Version')}
                  className="mt-4 flex items-center gap-2 rounded-xl bg-[#673AB7] hover:bg-[#5E35B1] px-4 py-2 text-sm font-semibold text-white"
                >
                  <BookmarkPlus className="h-4 w-4" />
                  <span>Create Initial Version Snapshot</span>
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {historyList.map((item) => {
                const isExpanded = expandedId === item.id;
                const checklistCount = getChecklistCount(item.checklistJson);

                return (
                  <div
                    key={item.id}
                    className={`rounded-2xl border bg-white dark:bg-[#18132B] p-4 transition-colors ${
                      isExpanded
                        ? 'border-[#7C4DFF]'
                        : 'border-[#E0D7F4] dark:border-[#362F4A]'
                    }`}
                  >
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => setExpandedId(isExpanded ? null : item.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setExpandedId(isExpanded ? null : item.id);
                        }
                      }}
                      className="flex items-start justify-between gap-3 cursor-pointer"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-[#4A4458] dark:text-[#C8C0DD] mb-1">
                          <span className="font-semibold text-[#673AB7] dark:text-[#D1C4E9]">
                            {item.changeSummary}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="flex items-center gap-1 tabular-nums">
                            <Clock className="h-3.5 w-3.5" />
                            {formatDate(item.timestamp)}
                          </span>
                        </div>
                        <h3 className="font-display text-base font-bold truncate">
                          {item.title || 'Untitled Note'}
                        </h3>
                        {item.content && (
                          <p
                            className={`mt-1 text-sm text-[#4A4458] dark:text-[#C8C0DD] whitespace-pre-wrap ${
                              isExpanded ? '' : 'line-clamp-3'
                            }`}
                          >
                            {item.content}
                          </p>
                        )}
                        {checklistCount > 0 && (
                          <div className="mt-2 flex items-center gap-1.5 text-xs font-medium text-[#673AB7] dark:text-[#D1C4E9] tabular-nums">
                            <CheckSquare className="h-3.5 w-3.5" />
                            <span>{checklistCount} checklist items included</span>
                          </div>
                        )}
                      </div>
                      <span className="p-1 text-[#4A4458] dark:text-[#C8C0DD]">
                        {isExpanded ? (
                          <ChevronUp className="h-4 w-4" />
                        ) : (
                          <ChevronDown className="h-4 w-4" />
                        )}
                      </span>
                    </div>

                    <div className="mt-3 pt-3 border-t border-[#E0D7F4] dark:border-[#362F4A] flex items-center justify-between gap-2">
                      <span className="text-xs font-mono tabular-nums text-[#4A4458]/70 dark:text-[#C8C0DD]/70">
                        Version #{item.id}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            saveManualHistorySnapshot(
                              {
                                id: noteId,
                                title: item.title,
                                content: item.content,
                                checklistJson: item.checklistJson,
                                attachmentsJson: item.attachmentsJson,
                                sketchPath: item.sketchPath ?? null,
                                smartCardMetaJson: item.smartCardMetaJson ?? null,
                                tableDataJson: item.tableDataJson ?? null,
                                codeBlocksJson: item.codeBlocksJson ?? null,
                                blocksJson: item.blocksJson ?? null,
                                tagsCsv: item.tagsCsv,
                              },
                              'Duplicate Version'
                            )
                          }
                          className="flex items-center gap-1.5 rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] px-3 py-1.5 text-xs font-semibold hover:bg-[#F3EEF9] dark:hover:bg-[#1E1835]"
                        >
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copy</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingRestore(item)}
                          className="flex items-center gap-1.5 rounded-xl bg-[#673AB7] hover:bg-[#5E35B1] px-3.5 py-1.5 text-xs font-semibold text-white"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>Restore</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </main>

      {pendingRestore && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setPendingRestore(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5 mb-3">
              <RotateCcw className="h-5 w-5 text-[#7C4DFF]" />
              <h3 className="font-display text-lg font-bold">Restore Previous Version?</h3>
            </div>
            <p className="text-sm text-[#4A4458] dark:text-[#C8C0DD] mb-3">
              Revert this note to the version saved on {formatDate(pendingRestore.timestamp)}?
            </p>
            <div className="rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] p-3 text-xs text-[#4A4458] dark:text-[#C8C0DD] mb-5">
              A safety backup of your current note state will be automatically created before reverting.
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingRestore(null)}
                className="rounded-xl px-4 py-2 text-sm font-medium hover:bg-black/5 dark:hover:bg-white/10"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const restored = revertNoteToHistory(noteId, pendingRestore.id);
                  setPendingRestore(null);
                  if (restored) {
                    onVersionRestored(restored);
                  }
                }}
                className="rounded-xl bg-[#673AB7] hover:bg-[#5E35B1] px-4 py-2 text-sm font-semibold text-white"
              >
                Restore Version
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
