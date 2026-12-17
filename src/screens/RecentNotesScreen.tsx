import React from 'react';
import { Clock, Menu } from 'lucide-react';
import { useNotes } from '../context/NotesContext';
import { Note } from '../types/models';
import { NoteCard } from '../components/NoteCard';
import { shareNoteContent } from '../utils/shareNote';

interface RecentNotesScreenProps {
  onNoteClick: (noteId: number) => void;
  onOpenDrawer: () => void;
  onOpenInfo: (note: Note) => void;
  onExportNote: (note: Note) => void;
  onViewHistory: (noteId: number) => void;
}

export function RecentNotesScreen({
  onNoteClick,
  onOpenDrawer,
  onOpenInfo,
  onExportNote,
  onViewHistory,
}: RecentNotesScreenProps) {
  const {
    recentNotes,
    settings,
    togglePinNote,
    toggleFavoriteNote,
    duplicateNote,
    setNotePrivacy,
    moveNoteToTrash,
    changeNoteColor,
    toggleArchiveNote,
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
        <h1 className="font-display text-xl font-bold">Recent Notes Timeline</h1>
      </header>

      <main className="flex-1 overflow-y-auto p-4 sm:p-6">
        {recentNotes.length === 0 ? (
          <div className="flex h-full min-h-[320px] flex-col items-center justify-center text-center">
            <Clock className="h-12 w-12 text-[#7C4DFF]/40 mb-3" />
            <h2 className="font-display text-base font-bold">No Recent Activity Yet</h2>
            <p className="mt-1 text-sm text-[#4A4458] dark:text-[#C8C0DD]">
              Your 10 most recently edited notes appear here.
            </p>
          </div>
        ) : (
          <div className="mx-auto max-w-4xl space-y-3">
            {recentNotes.map((note) => (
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
                onToggleArchive={() => toggleArchiveNote(note.id)}
              />
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
