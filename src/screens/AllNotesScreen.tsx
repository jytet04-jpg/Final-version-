import React, { useState, useEffect } from 'react';
import {
  ArrowDownUp,
  BarChart3,
  CheckSquare,
  FilePlus2,
  Grid2x2,
  List,
  Menu,
  Network,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useNotes } from '../context/NotesContext';
import { Note, NoteSortCriteria, NoteType } from '../types/models';
import { NoteCard } from '../components/NoteCard';
import { NoteStatisticsDialog } from '../components/NoteStatisticsDialog';
import { shareNoteContent } from '../utils/shareNote';

interface AllNotesScreenProps {
  onNoteClick: (noteId: number) => void;
  onCreateNote: (type: NoteType) => void;
  onOpenDrawer: () => void;
  onOpenInfo: (note: Note) => void;
  onExportNote: (note: Note) => void;
  onViewHistory: (noteId: number) => void;
}

export function AllNotesScreen({
  onNoteClick,
  onCreateNote,
  onOpenDrawer,
  onOpenInfo,
  onExportNote,
  onViewHistory,
}: AllNotesScreenProps) {
  const {
    filterState,
    filteredNotes,
    rawNotes,
    archivedNotes,
    privateNotes,
    isPrivateSafeUnlocked,
    allNotebooks,
    allTags,
    settings,
    updateSearchQuery,
    setNotebookFilter,
    setTagFilter,
    setSortOrder,
    toggleViewMode,
    togglePinNote,
    toggleFavoriteNote,
    duplicateNote,
    setNotePrivacy,
    moveNoteToTrash,
    moveNotesToTrash,
    changeNoteColor,
    toggleArchiveNote,
    selectSection,
    registerBackHandler,
    emitToast,
  } = useNotes();

  const [showStatsDialog, setShowStatsDialog] = useState(false);
  const [selectedNoteIds, setSelectedNoteIds] = useState<number[]>([]);

  const isSelectionMode = selectedNoteIds.length > 0;
  const selectedIdSet = React.useMemo(() => new Set(selectedNoteIds), [selectedNoteIds]);
  const allFilteredSelected =
    filteredNotes.length > 0 && filteredNotes.every((n) => selectedIdSet.has(n.id));

  useEffect(() => {
    const validIds = new Set(filteredNotes.map((n) => n.id));
    setSelectedNoteIds((prev) => {
      const next = prev.filter((id) => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [filteredNotes]);

  useEffect(() => {
    if (!isSelectionMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedNoteIds([]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isSelectionMode]);

  useEffect(() => {
    return registerBackHandler(() => {
      if (showStatsDialog) {
        setShowStatsDialog(false);
        return true;
      }
      if (selectedNoteIds.length > 0) {
        setSelectedNoteIds([]);
        return true;
      }
      return false;
    });
  }, [registerBackHandler, showStatsDialog, selectedNoteIds.length]);

  const handleStartSelection = (noteId: number) => {
    setSelectedNoteIds((prev) => (prev.includes(noteId) ? prev : [...prev, noteId]));
  };

  const handleToggleSelect = (noteId: number) => {
    setSelectedNoteIds((prev) =>
      prev.includes(noteId) ? prev.filter((id) => id !== noteId) : [...prev, noteId]
    );
  };

  const handleToggleSelectAll = () => {
    if (allFilteredSelected) {
      setSelectedNoteIds([]);
    } else {
      setSelectedNoteIds(filteredNotes.map((n) => n.id));
    }
  };

  const handleDeleteSelected = () => {
    if (selectedNoteIds.length === 0) return;
    moveNotesToTrash(selectedNoteIds);
    setSelectedNoteIds([]);
  };

  const accent = settings.accentColorHex || '#7C4DFF';
  const activeNotebook =
    filterState.selectedNotebookId !== null
      ? allNotebooks.find((nb) => nb.id === filterState.selectedNotebookId) ?? null
      : null;

  const handleShareNote = (note: Note) => {
    void shareNoteContent(note, emitToast);
  };

  return (
    <div className="flex h-full flex-col">
      {/* Top Bar & Search / Filter Controls */}
      <header className="sticky top-0 z-20 border-b border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC]/95 dark:bg-[#0F0C1B]/95 backdrop-blur-sm px-3 sm:px-6 py-3 sm:py-3.5">
        {isSelectionMode ? (
          <div className="flex flex-wrap items-center justify-between gap-2 py-0.5">
            <div className="flex items-center gap-2 sm:gap-3">
              <button
                type="button"
                onClick={() => setSelectedNoteIds([])}
                className="rounded-xl p-2 text-[#1C1833] dark:text-[#F0EBF9] hover:bg-black/5 dark:hover:bg-white/10"
                aria-label="Cancel selection"
              >
                <X className="h-5 w-5" />
              </button>
              <span className="font-display text-sm sm:text-base font-bold text-[#1C1833] dark:text-[#F0EBF9] tabular-nums">
                {selectedNoteIds.length} selected
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleToggleSelectAll}
                className="flex items-center gap-1.5 rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] px-3 py-2 text-xs sm:text-sm font-semibold text-[#1C1833] dark:text-[#F0EBF9] hover:bg-[#F3EEF9] dark:hover:bg-[#1E1835]"
              >
                <CheckSquare className="h-4 w-4 text-[#7C4DFF]" />
                <span>{allFilteredSelected ? 'Clear' : 'Select All'}</span>
              </button>
              <button
                type="button"
                onClick={handleDeleteSelected}
                className="flex items-center gap-1.5 rounded-xl bg-red-600 hover:bg-red-700 px-3.5 py-2 text-xs sm:text-sm font-semibold text-white shadow-sm transition-colors"
              >
                <Trash2 className="h-4 w-4" />
                <span>Delete ({selectedNoteIds.length})</span>
              </button>
            </div>
          </div>
        ) : (
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={onOpenDrawer}
            className="lg:hidden order-1 rounded-xl p-2 text-[#1C1833] dark:text-[#F0EBF9] hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
            aria-label="Open navigation"
          >
            <Menu className="h-5 w-5" />
          </button>

          <div className="relative order-2 flex-1 min-w-[130px]">
            <Search className="pointer-events-none absolute left-3 sm:left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#4A4458] dark:text-[#C8C0DD]" />
            <input
              type="text"
              value={filterState.searchQuery}
              onChange={(e) => updateSearchQuery(e.target.value)}
              placeholder="Search notes..."
              className="w-full rounded-full border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] pl-9 sm:pl-10 pr-8 py-2 text-sm text-[#1C1833] dark:text-[#F0EBF9] placeholder:text-[#4A4458]/60 dark:placeholder:text-[#C8C0DD]/60 focus:border-[#7C4DFF] focus:outline-none"
            />
            {filterState.searchQuery && (
              <button
                type="button"
                onClick={() => updateSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-[#4A4458] dark:text-[#C8C0DD] hover:bg-black/5 dark:hover:bg-white/10"
                aria-label="Clear search"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="order-4 sm:order-3 flex w-full sm:w-auto items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => selectSection('MIND_MAP')}
              className="rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-2 sm:p-2.5 text-[#673AB7] dark:text-[#D1C4E9] hover:bg-[#F3EEF9] dark:hover:bg-[#1E1835] transition-colors shrink-0"
              title="Mind Map Visualization"
              aria-label="Mind Map Visualization"
            >
              <Network className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => setShowStatsDialog(true)}
              className="rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-2 sm:p-2.5 text-[#673AB7] dark:text-[#D1C4E9] hover:bg-[#F3EEF9] dark:hover:bg-[#1E1835] transition-colors shrink-0"
              title="Note Statistics"
              aria-label="Note Statistics"
            >
              <BarChart3 className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={toggleViewMode}
              className="rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-2 sm:p-2.5 text-[#1C1833] dark:text-[#F0EBF9] hover:bg-[#F3EEF9] dark:hover:bg-[#1E1835] transition-colors shrink-0"
              title={
                filterState.viewMode === 'GRID'
                  ? 'Switch to List View'
                  : 'Switch to Grid View'
              }
              aria-label="Toggle Grid/List View"
            >
              {filterState.viewMode === 'GRID' ? (
                <List className="h-4 w-4" />
              ) : (
                <Grid2x2 className="h-4 w-4" />
              )}
            </button>
          </div>

          <div className="order-3 sm:order-4 shrink-0">
            <button
              type="button"
              onClick={() => onCreateNote('TEXT')}
              style={{ backgroundColor: accent }}
              className="flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs sm:px-4 sm:py-2.5 sm:text-sm font-semibold text-white shadow-sm hover:opacity-95 transition-opacity whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              <span>New Note</span>
            </button>
          </div>
        </div>
        )}

        {/* Filter Bar */}
        <div className="mt-2.5 sm:mt-3 flex flex-wrap items-center gap-2">
          <select
            value={filterState.selectedNotebookId ?? ''}
            onChange={(e) =>
              setNotebookFilter(e.target.value ? Number(e.target.value) : null)
            }
            aria-label="Filter by notebook"
            className="max-w-full min-w-0 rounded-lg border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] px-2.5 sm:px-3 py-1.5 text-xs font-medium text-[#1C1833] dark:text-[#F0EBF9] focus:border-[#7C4DFF] focus:outline-none"
          >
            <option value="">All Notebooks</option>
            {allNotebooks.map((nb) => (
              <option key={nb.id} value={nb.id}>
                {nb.name}
              </option>
            ))}
          </select>

          {allTags.length > 0 && (
            <select
              value={filterState.selectedTag ?? ''}
              onChange={(e) => setTagFilter(e.target.value || null)}
              aria-label="Filter by tag"
              className="max-w-full min-w-0 rounded-lg border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] px-2.5 sm:px-3 py-1.5 text-xs font-medium text-[#1C1833] dark:text-[#F0EBF9] focus:border-[#7C4DFF] focus:outline-none"
            >
              <option value="">All Tags</option>
              {allTags.map((tag) => (
                <option key={tag.id} value={tag.name}>
                  #{tag.name}
                </option>
              ))}
            </select>
          )}

          <div className="ml-auto flex items-center gap-1.5">
            <select
              value={filterState.sortOrder.criteria}
              onChange={(e) =>
                setSortOrder({
                  ...filterState.sortOrder,
                  criteria: e.target.value as NoteSortCriteria,
                })
              }
              aria-label="Sort criteria"
              className="rounded-lg border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] px-2.5 py-1.5 text-xs font-medium text-[#1C1833] dark:text-[#F0EBF9] focus:border-[#7C4DFF] focus:outline-none"
            >
              <option value="LAST_MODIFIED">Last Modified</option>
              <option value="DATE_CREATED">Date Created</option>
              <option value="TITLE">Title</option>
            </select>
            <button
              type="button"
              onClick={() =>
                setSortOrder({
                  ...filterState.sortOrder,
                  direction:
                    filterState.sortOrder.direction === 'DESCENDING'
                      ? 'ASCENDING'
                      : 'DESCENDING',
                })
              }
              className="flex items-center gap-1 rounded-lg border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] px-2.5 py-1.5 text-xs font-medium text-[#4A4458] dark:text-[#C8C0DD] hover:bg-[#F3EEF9] dark:hover:bg-[#1E1835]"
              title="Toggle sort direction"
            >
              <ArrowDownUp className="h-3.5 w-3.5" />
              <span>{filterState.sortOrder.direction === 'DESCENDING' ? 'Desc' : 'Asc'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Grid/List Content */}
      <main className="flex-1 overflow-y-auto p-4 sm:p-6">
        {filteredNotes.length === 0 ? (
          <div className="flex h-full min-h-[360px] flex-col items-center justify-center text-center px-6">
            <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-[#EDE7F6] dark:bg-[#231D3A] text-[#673AB7] dark:text-[#B388FF]">
              <FilePlus2 className="h-8 w-8" />
            </div>
            <h2 className="font-display text-lg font-bold text-[#1C1833] dark:text-[#F0EBF9]">
              {activeNotebook &&
              !filterState.searchQuery &&
              filterState.selectedTag === null &&
              filterState.selectedType === null
                ? `No notes in "${activeNotebook.name}" yet`
                : filterState.searchQuery ||
                  filterState.selectedNotebookId !== null ||
                  filterState.selectedTag !== null ||
                  filterState.selectedType !== null
                ? 'No matching notes'
                : 'No notes yet'}
            </h2>
            <p className="mt-1.5 max-w-sm text-sm text-[#4A4458] dark:text-[#C8C0DD]">
              {activeNotebook &&
              !filterState.searchQuery &&
              filterState.selectedTag === null &&
              filterState.selectedType === null
                ? `Notes you create here will be added directly to "${activeNotebook.name}".`
                : filterState.searchQuery ||
                  filterState.selectedNotebookId !== null ||
                  filterState.selectedTag !== null ||
                  filterState.selectedType !== null
                ? 'Try clearing your search or active filters to see all notes.'
                : 'Create your first text note in InkPad with photos, sketches, PDFs, tables, and more.'}
            </p>
            <button
              type="button"
              onClick={() => onCreateNote('TEXT')}
              style={{ backgroundColor: accent }}
              className="mt-5 flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:opacity-95"
            >
              <Plus className="h-4 w-4" />
              <span>
                {activeNotebook ? `Create Note in ${activeNotebook.name}` : 'Create First Note'}
              </span>
            </button>
          </div>
        ) : filterState.viewMode === 'GRID' ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {filteredNotes.map((note) => (
              <NoteCard
                key={note.id}
                note={note}
                isListView={false}
                showTimeMode={settings.timeDisplayMode}
                selectionMode={isSelectionMode}
                isSelected={selectedIdSet.has(note.id)}
                onLongPress={() => handleStartSelection(note.id)}
                onToggleSelect={() => handleToggleSelect(note.id)}
                onClick={() => onNoteClick(note.id)}
                onPinToggle={() => togglePinNote(note.id)}
                onFavoriteToggle={() => toggleFavoriteNote(note.id)}
                onDuplicate={() => duplicateNote(note.id)}
                onTogglePrivate={() => setNotePrivacy(note.id, !note.isPrivate)}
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
        ) : (
          <div className="space-y-3 max-w-4xl mx-auto">
            {filteredNotes.map((note) => (
              <NoteCard
                key={note.id}
                note={note}
                isListView={true}
                showTimeMode={settings.timeDisplayMode}
                selectionMode={isSelectionMode}
                isSelected={selectedIdSet.has(note.id)}
                onLongPress={() => handleStartSelection(note.id)}
                onToggleSelect={() => handleToggleSelect(note.id)}
                onClick={() => onNoteClick(note.id)}
                onPinToggle={() => togglePinNote(note.id)}
                onFavoriteToggle={() => toggleFavoriteNote(note.id)}
                onDuplicate={() => duplicateNote(note.id)}
                onTogglePrivate={() => setNotePrivacy(note.id, !note.isPrivate)}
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

      {showStatsDialog && (
        <NoteStatisticsDialog
          notes={[
            ...rawNotes,
            ...archivedNotes,
            ...(isPrivateSafeUnlocked ? privateNotes : []),
          ]}
          privateNotesCount={privateNotes.length}
          notebooks={allNotebooks}
          onDismiss={() => setShowStatsDialog(false)}
        />
      )}
    </div>
  );
}
