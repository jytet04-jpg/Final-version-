import React, { useMemo } from 'react';
import { BarChart3, FileText, Folder, Pin, Shield, Tag, Type, X } from 'lucide-react';
import { Note, Notebook } from '../types/models';
import { getNoteWordAndCharCount } from '../utils/noteText';

interface NoteStatisticsDialogProps {
  notes: Note[];
  notebooks: Notebook[];
  privateNotesCount?: number;
  onDismiss: () => void;
}

export function NoteStatisticsDialog({
  notes,
  notebooks,
  privateNotesCount,
  onDismiss,
}: NoteStatisticsDialogProps) {
  const stats = useMemo(() => {
    const totals = notes.reduce(
      (acc, n) => {
        const counts = getNoteWordAndCharCount(n);
        acc.words += counts.words;
        acc.chars += counts.chars;
        return acc;
      },
      { words: 0, chars: 0 }
    );
    const totalWords = totals.words;
    const totalCharacters = totals.chars;
    const pinnedCount = notes.filter((n) => n.isPinned).length;
    const privateCount =
      typeof privateNotesCount === 'number'
        ? privateNotesCount
        : notes.filter((n) => n.isPrivate).length;

    const tagFreq = new Map<string, number>();
    notes.forEach((n) => {
      n.tagsCsv
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .forEach((tag) => {
          tagFreq.set(tag, (tagFreq.get(tag) || 0) + 1);
        });
    });

    const topTags = Array.from(tagFreq.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);

    return {
      totalNotes: notes.length,
      totalWords,
      totalCharacters,
      pinnedCount,
      privateCount,
      topTags,
    };
  }, [notes, privateNotesCount]);

  const metrics = [
    { label: 'Total Notes', value: stats.totalNotes.toLocaleString(), icon: FileText },
    { label: 'Total Words', value: stats.totalWords.toLocaleString(), icon: Type },
    { label: 'Total Characters', value: stats.totalCharacters.toLocaleString(), icon: BarChart3 },
    { label: 'Notebooks', value: notebooks.length.toLocaleString(), icon: Folder },
    { label: 'Pinned Notes', value: stats.pinnedCount.toLocaleString(), icon: Pin },
    { label: 'PrivateSafe Notes', value: stats.privateCount.toLocaleString(), icon: Shield },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onDismiss}
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-6 shadow-xl text-[#1C1833] dark:text-[#F0EBF9]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2.5">
            <BarChart3 className="h-5 w-5 text-[#7C4DFF]" />
            <h3 className="font-display text-lg font-bold">Note Statistics & Analytics</h3>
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
        <p className="text-xs text-[#4A4458] dark:text-[#C8C0DD] mb-4">
          Analytics computed locally from your offline storage.
        </p>

        <div className="grid grid-cols-2 gap-3 mb-5">
          {metrics.map((m) => {
            const Icon = m.icon;
            return (
              <div
                key={m.label}
                className="rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] p-3.5"
              >
                <div className="flex items-center justify-between">
                  <Icon className="h-4 w-4 text-[#7C4DFF]" />
                  <span className="font-display text-xl font-bold tabular-nums">{m.value}</span>
                </div>
                <div className="mt-1 text-xs text-[#4A4458] dark:text-[#C8C0DD]">{m.label}</div>
              </div>
            );
          })}
        </div>

        <div>
          <h4 className="font-display text-sm font-bold mb-2">Most Frequently Used Tags</h4>
          {stats.topTags.length === 0 ? (
            <div className="rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] p-3 text-xs text-[#4A4458] dark:text-[#C8C0DD]">
              No tags added to notes yet.
            </div>
          ) : (
            <div className="divide-y divide-[#E0D7F4] dark:divide-[#362F4A] rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835]">
              {stats.topTags.map(([tag, count]) => (
                <div key={tag} className="flex items-center justify-between px-3.5 py-2.5 text-sm">
                  <span className="flex items-center gap-2 font-medium">
                    <Tag className="h-3.5 w-3.5 text-[#7C4DFF]" />#{tag}
                  </span>
                  <span className="text-xs font-semibold tabular-nums text-[#4A4458] dark:text-[#C8C0DD]">
                    {count} {count === 1 ? 'note' : 'notes'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={onDismiss}
            className="rounded-xl bg-[#673AB7] hover:bg-[#5E35B1] px-5 py-2 text-sm font-semibold text-white transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
