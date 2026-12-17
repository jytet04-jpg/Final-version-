import React from 'react';
import { Calendar, Clock, FileText, Folder, Info, Shield, Tag, Type, X } from 'lucide-react';
import { Note } from '../types/models';
import { NOTE_TYPE_LABELS } from '../constants/theme';
import { getNoteWordAndCharCount } from '../utils/noteText';

import { useNotes } from '../context/NotesContext';

interface NoteInfoSheetProps {
  note: Note;
  onDismiss: () => void;
}

export function NoteInfoSheet({ note, onDismiss }: NoteInfoSheetProps) {
  const { isPrivateSafeUnlocked } = useNotes();
  const isLocked = note.isPrivate && !isPrivateSafeUnlocked;
  const counts = isLocked ? { words: 0, chars: 0 } : getNoteWordAndCharCount(note);

  const formatDate = (ts: number) =>
    new Date(ts).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

  const tags = isLocked
    ? []
    : note.tagsCsv
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onDismiss}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-6 shadow-xl text-[#1C1833] dark:text-[#F0EBF9]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 mb-5">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EDE7F6] dark:bg-[#282046] text-[#673AB7] dark:text-[#D1C4E9]">
              <Info className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-display text-lg font-bold">Note Metadata & Info</h3>
              <p className="text-xs text-[#4A4458] dark:text-[#C8C0DD] truncate">
                {isLocked ? 'Private Note (Locked)' : note.title || 'Untitled Note'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            className="rounded-lg p-1.5 text-[#4A4458] dark:text-[#C8C0DD] hover:bg-black/5 dark:hover:bg-white/10"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-2.5 text-sm">
          <div className="flex items-center justify-between rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3.5 py-2.5">
            <span className="flex items-center gap-2 text-[#4A4458] dark:text-[#C8C0DD]">
              <Folder className="h-4 w-4 text-[#7C4DFF]" />
              Notebook
            </span>
            <span className="font-semibold">
              {isLocked ? 'PrivateSafe (Locked)' : note.notebookName || 'Uncategorized'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3.5 py-2.5">
              <div className="flex items-center gap-1.5 text-xs text-[#4A4458] dark:text-[#C8C0DD]">
                <Type className="h-3.5 w-3.5 text-[#7C4DFF]" />
                Word Count
              </div>
              <div className="mt-0.5 font-semibold tabular-nums">
                {isLocked ? 'Locked' : `${counts.words} words`}
              </div>
            </div>
            <div className="rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3.5 py-2.5">
              <div className="flex items-center gap-1.5 text-xs text-[#4A4458] dark:text-[#C8C0DD]">
                <FileText className="h-3.5 w-3.5 text-[#7C4DFF]" />
                Character Count
              </div>
              <div className="mt-0.5 font-semibold tabular-nums">
                {isLocked ? 'Locked' : `${counts.chars} chars`}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3.5 py-2.5">
            <span className="flex items-center gap-2 text-[#4A4458] dark:text-[#C8C0DD]">
              <Calendar className="h-4 w-4 text-[#7C4DFF]" />
              Created
            </span>
            <span className="font-medium tabular-nums">{formatDate(note.createdTimestamp)}</span>
          </div>

          <div className="flex items-center justify-between rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3.5 py-2.5">
            <span className="flex items-center gap-2 text-[#4A4458] dark:text-[#C8C0DD]">
              <Clock className="h-4 w-4 text-[#7C4DFF]" />
              Last Modified
            </span>
            <span className="font-medium tabular-nums">{formatDate(note.updatedTimestamp)}</span>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3.5 py-2.5">
              <div className="text-xs text-[#4A4458] dark:text-[#C8C0DD]">Note Type</div>
              <div className="mt-0.5 font-semibold">{NOTE_TYPE_LABELS[note.type]}</div>
            </div>
            <div className="rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3.5 py-2.5">
              <div className="flex items-center gap-1.5 text-xs text-[#4A4458] dark:text-[#C8C0DD]">
                <Shield className="h-3.5 w-3.5 text-[#7C4DFF]" />
                Privacy
              </div>
              <div className="mt-0.5 font-semibold">
                {note.isPrivate ? 'PrivateSafe' : 'Public'}
              </div>
            </div>
          </div>

          {tags.length > 0 && (
            <div className="rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3.5 py-2.5">
              <div className="flex items-center gap-1.5 text-xs text-[#4A4458] dark:text-[#C8C0DD] mb-1">
                <Tag className="h-3.5 w-3.5 text-[#7C4DFF]" />
                Tags
              </div>
              <div className="font-medium">
                {tags.map((t) => `#${t}`).join(' · ')}
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onDismiss}
          className="mt-5 w-full rounded-xl bg-[#673AB7] hover:bg-[#5E35B1] px-4 py-2.5 text-sm font-semibold text-white transition-colors"
        >
          Done
        </button>
      </div>
    </div>
  );
}
