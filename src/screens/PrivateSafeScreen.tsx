import React, { useEffect, useState } from 'react';
import { Lock, LockOpen, Menu, Shield } from 'lucide-react';
import { useNotes } from '../context/NotesContext';
import { Note } from '../types/models';
import { NoteCard } from '../components/NoteCard';
import { PrivateSafeAuthDialog } from '../components/PrivateSafeAuthDialog';
import { shareNoteContent } from '../utils/shareNote';

interface PrivateSafeScreenProps {
  onNoteClick: (noteId: number) => void;
  onOpenDrawer: () => void;
  onOpenInfo: (note: Note) => void;
  onExportNote: (note: Note) => void;
  onViewHistory: (noteId: number) => void;
}

export function PrivateSafeScreen({
  onNoteClick,
  onOpenDrawer,
  onOpenInfo,
  onExportNote,
  onViewHistory,
}: PrivateSafeScreenProps) {
  const {
    privateNotes,
    isPrivateSafeUnlocked,
    isLanClient,
    settings,
    unlockPrivateSafe,
    setPrivateSafePasscode,
    lockPrivateSafe,
    togglePinNote,
    toggleFavoriteNote,
    duplicateNote,
    setNotePrivacy,
    moveNoteToTrash,
    changeNoteColor,
    toggleArchiveNote,
    registerBackHandler,
    emitToast,
  } = useNotes();

  const [showAuthDialog, setShowAuthDialog] = useState(false);

  useEffect(() => {
    return registerBackHandler(() => {
      if (showAuthDialog) {
        setShowAuthDialog(false);
        return true;
      }
      return false;
    });
  }, [registerBackHandler, showAuthDialog]);

  const hasPasscode = Boolean(settings.privateSafePasscode);
  const accent = settings.accentColorHex || '#7C4DFF';

  const handleShareNote = (note: Note) => {
    void shareNoteContent(note, emitToast);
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
            <Shield className="h-5 w-5 text-[#7C4DFF] shrink-0" />
            <h1 className="font-display text-lg sm:text-xl font-bold truncate">PrivateSafe</h1>
            {isPrivateSafeUnlocked && (
              <span className="ml-1 text-xs font-medium text-[#4A4458] dark:text-[#C8C0DD] tabular-nums shrink-0">
                · {privateNotes.length} {privateNotes.length === 1 ? 'note' : 'notes'}
              </span>
            )}
          </div>
        </div>

        {isPrivateSafeUnlocked ? (
          <button
            type="button"
            onClick={lockPrivateSafe}
            className="flex items-center gap-1.5 rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] px-3.5 py-2 text-xs font-semibold text-[#1C1833] dark:text-[#F0EBF9] hover:bg-[#F3EEF9] dark:hover:bg-[#1E1835] transition-colors shrink-0"
          >
            <Lock className="h-3.5 w-3.5" />
            <span>Lock Vault</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              if (!hasPasscode && isLanClient) {
                emitToast('PrivateSafe passcode must be set on the host device');
                return;
              }
              setShowAuthDialog(true);
            }}
            style={{ backgroundColor: accent }}
            className="flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white shadow-sm hover:opacity-95 transition-opacity shrink-0"
          >
            <LockOpen className="h-3.5 w-3.5" />
            <span>
              {hasPasscode
                ? 'Unlock Vault'
                : isLanClient
                ? 'Set PIN on Host'
                : 'Set Passcode'}
            </span>
          </button>
        )}
      </header>

      <main className="flex-1 overflow-y-auto p-4 sm:p-6">
        {!isPrivateSafeUnlocked ? (
          <div className="flex h-full min-h-[360px] flex-col items-center justify-center text-center px-6">
            <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-[#EDE7F6] dark:bg-[#231D3A] text-[#7C4DFF]">
              <Lock className="h-8 w-8" />
            </div>
            <h2 className="font-display text-lg font-bold">PrivateSafe is Locked</h2>
            <p className="mt-1.5 max-w-sm text-sm text-[#4A4458] dark:text-[#C8C0DD]">
              {hasPasscode
                ? `Enter your local PIN passcode to view ${privateNotes.length} protected note${privateNotes.length === 1 ? '' : 's'}.`
                : isLanClient
                ? 'Ask the host device to configure a PrivateSafe PIN passcode before opening private notes.'
                : 'Set a local numeric PIN passcode to protect and view your private notes.'}
            </p>
            <button
              type="button"
              disabled={!hasPasscode && isLanClient}
              onClick={() => {
                if (!hasPasscode && isLanClient) {
                  emitToast('PrivateSafe passcode must be set on the host device');
                  return;
                }
                setShowAuthDialog(true);
              }}
              style={{ backgroundColor: accent }}
              className="mt-5 flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:opacity-95 disabled:opacity-50"
            >
              <LockOpen className="h-4 w-4" />
              <span>
                {hasPasscode
                  ? 'Unlock with PIN'
                  : isLanClient
                  ? 'PIN Must Be Set on Host'
                  : 'Set Passcode & Unlock'}
              </span>
            </button>
          </div>
        ) : privateNotes.length === 0 ? (
          <div className="flex h-full min-h-[320px] flex-col items-center justify-center text-center px-6">
            <Shield className="h-12 w-12 text-[#7C4DFF]/40 mb-3" />
            <h2 className="font-display text-base font-bold">PrivateSafe is Empty</h2>
            <p className="mt-1 max-w-sm text-sm text-[#4A4458] dark:text-[#C8C0DD]">
              Mark any note as private from its card menu or editor to keep it secured inside your vault.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {privateNotes.map((note) => (
              <NoteCard
                key={note.id}
                note={note}
                isListView={false}
                showTimeMode={settings.timeDisplayMode}
                revealPrivateContent={true}
                onClick={() => onNoteClick(note.id)}
                onPinToggle={() => togglePinNote(note.id)}
                onFavoriteToggle={() => toggleFavoriteNote(note.id)}
                onDuplicate={() => duplicateNote(note.id)}
                onTogglePrivate={() => setNotePrivacy(note.id, false)}
                onDelete={() => moveNoteToTrash(note.id)}
                onExport={() => onExportNote(note)}
                onShare={() => handleShareNote(note)}
                onInfo={() => onOpenInfo(note)}
                onChangeColor={(hex) => changeNoteColor(note.id, hex)}
                onViewHistory={() => onViewHistory(note.id)}
                onToggleArchive={() => toggleArchiveNote(note.id)}
              />
            ))}
          </div>
        )}
      </main>

      {showAuthDialog && (
        <PrivateSafeAuthDialog
          isSetPasscodeMode={!hasPasscode}
          onConfirm={(pin) => {
            if (!hasPasscode) {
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
          onDismiss={() => setShowAuthDialog(false)}
        />
      )}
    </div>
  );
}
