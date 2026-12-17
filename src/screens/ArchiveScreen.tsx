import React from 'react';
import { Archive, Menu } from 'lucide-react';
import { useNotes } from '../context/NotesContext';
import { Note } from '../types/models';
import { NoteCard } from '../components/NoteCard';
import { shareNoteContent } from '../utils/shareNote';

interface ArchiveScreenProps {
  onNoteClick: (noteId: number) => void;
  onOpenDrawer: () => void;
  onOpenInfo: (note: Note) => void;
  onExportNote: (note: Note) => void;
  onViewHistory: (noteId: number) => void;
}

export function ArchiveScreen({
  onNoteClick,
  onOpenDrawer,
  onOpenInfo,
  onExportNote,
  onViewHistory,
}: ArchiveScreenProps) {
  const {
    archivedNotes,
    settings,
    togglePinNote,
    toggleFavoriteNote,
    duplicateNote,
    setNotePrivacy,
    moveNoteToTrash,
    changeNoteColor,
    unarchiveNote,
    emitToast,
  } = useNotes();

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
        <h1 className="font-display text-xl font-bold">Archive</h1>
      </header>

      <main className="flex-1 overflow-y-auto p-4 sm:p-6">
        {archivedNotes.length === 0 ? (
          <div className="flex h-full min-h-[320px] flex-col items-center justify-center text-center">
            <Archive className="h-12 w-12 text-[#7C4DFF]/40 mb-3" />
            <h2 className="font-display text-base font-bold">No Archived Notes</h2>
            <p className="mt-1 text-sm text-[#4A4458] dark:text-[#C8C0DD]">
              Notes you archive will appear here, hidden from All Notes.
            </p>
          </div>
        ) : (
          <div className="mx-auto max-w-4xl space-y-3">
            {archivedNotes.map((note) => (
              <NoteCard
                key={note.id}
                note={note}
                isListView={true}
                showTimeMode={settings.timeDisplayMode}
                onClick={() => onNoteClick(note.id)}
                onPinToggle={() => togglePinNote(note.id)}
                onFavoriteToggle={() => toggleFavoriteNote(note.id)}
                onDuplicate={() => duplicateNote(note.id)}
                onTogglePrivate={() => setNotePrivacy(note.id, !note.isPrivate)}
                onDelete={() => moveNoteToTrash(note.id)}
                onExport={() => onExportNote(note)}
                onShare={() => void shareNoteContent(note, emitToast)}
                onInfo={() => onOpenInfo(note)}
                onChangeColor={(hex) => changeNoteColor(note.id, hex)}
                onViewHistory={() => onViewHistory(note.id)}
                onToggleArchive={() => unarchiveNote(note.id)}
              />
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
